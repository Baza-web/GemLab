import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import { LaboratoryStatus, Plan, PlanTier, Subscription, SubscriptionStatus } from "@prisma/client";
import { PrismaService } from "../prisma/prisma.service";
import { SubscriptionService } from "../subscription/subscription.service";
import { BillingConfig, STARTER_PACK, TRIAL_DAYS } from "./billing.config";
import { StripeClient, StripeError, StripeList, StripeParams, StripeSession, StripeSubscription } from "./stripe.client";

const PRODUCT_PREFIX = "gemlab_";
const TIER_ORDER: PlanTier[] = [PlanTier.STARTER, PlanTier.PROFESSIONAL, PlanTier.BUSINESS];

const STATUS: Record<string, SubscriptionStatus> = {
  incomplete: SubscriptionStatus.INCOMPLETE,
  incomplete_expired: SubscriptionStatus.CANCELLED,
  trialing: SubscriptionStatus.TRIALING,
  active: SubscriptionStatus.ACTIVE,
  past_due: SubscriptionStatus.PAST_DUE,
  unpaid: SubscriptionStatus.CANCELLED,
  paused: SubscriptionStatus.CANCELLED,
  canceled: SubscriptionStatus.CANCELLED,
};
/** Being paid for: a second subscription would charge twice. */
const RUNNING = new Set(["trialing", "active", "past_due"]);
/** Not usable and not ended either. Ended for good before a new start. */
const STALLED = new Set(["incomplete", "unpaid", "paused"]);
/** Stripe's shortest life for a payment page. */
const PAGE_LIFE_S = 31 * 60;

/** A plan agreed with the laboratory directly, not sold by card. */
const isArranged = (own: Subscription) =>
  own.arrangedByHand || (!own.stripeCustomerId && own.status !== SubscriptionStatus.INCOMPLETE);

const fromUnix = (seconds: number | null) => (seconds === null ? null : new Date(seconds * 1000));

/**
 * Card payment through Stripe (docs/billing.md). Stripe decides what has been
 * paid; this service only copies its answer. Every notice and every return
 * from the payment page leads to the same `sync`, which reads the current
 * state from Stripe, so a late, repeated or out-of-order notice is harmless.
 */
@Injectable()
export class BillingService {
  private readonly logger = new Logger(BillingService.name);
  /** One change at a time per laboratory. In-process: correct while one API
   * container runs. */
  private readonly queues = new Map<string, Promise<unknown>>();
  private readonly knownProducts = new Set<string>();
  private portalConfiguration: string | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly stripe: StripeClient,
    private readonly config: BillingConfig,
    private readonly subscriptions: SubscriptionService,
  ) {}

  /** What a visitor may be offered now. */
  async offer() {
    if (!this.config.enabled) return { open: false as const };
    return { open: true as const, trialDays: TRIAL_DAYS, starterPack: STARTER_PACK, plans: await this.sellablePlans() };
  }

  async overview(laboratoryId: string) {
    const laboratory = await this.prisma.laboratory.findUniqueOrThrow({
      where: { id: laboratoryId },
      select: { slug: true, status: true, signedUpOnline: true, subscription: { include: { plan: true } } },
    });
    const own = laboratory.subscription;
    // A plan the platform admin set by hand is not sold or changed here.
    const arranged = !own || isArranged(own);
    return {
      enabled: this.config.enabled,
      testMode: this.config.testMode,
      laboratoryCode: laboratory.slug,
      arranged,
      awaitingApproval: laboratory.signedUpOnline && laboratory.status !== LaboratoryStatus.ACTIVE,
      cardPriceMonthly: own?.cardPriceMonthly ? Number(own.cardPriceMonthly) : null,
      status: own?.status ?? SubscriptionStatus.ACTIVE,
      plan: own ? { tier: own.plan.tier, name: own.plan.name } : null,
      trialEndsAt: own?.trialEndsAt ?? null,
      renewsAt: own?.renewsAt ?? null,
      cancelAtPeriodEnd: own?.cancelAtPeriodEnd ?? false,
      trialDays: own?.trialEndsAt ? 0 : TRIAL_DAYS,
      starterPack: { ...STARTER_PACK, bought: !!own?.starterPackPaidAt, left: own?.packCertificatesLeft ?? 0 },
      plans: arranged ? [] : await this.sellablePlans(),
      allowance: await this.subscriptions.getAllowance(laboratoryId),
    };
  }

  /** Opens Stripe's page to start a plan. */
  startPlan(laboratoryId: string, email: string, tier: PlanTier): Promise<{ url: string }> {
    return this.oneAtATime(laboratoryId, async () => {
      const own = await this.ownOrThrow(laboratoryId);
      const plan = await this.sellablePlan(tier);
      const customer = await this.customer(own, email);
      // In this order: once no page is open, nothing can start behind the check.
      await this.closeOpenSessions(customer, "subscription");
      const existing = await this.stripeSubscriptions(customer);
      if (existing.some((sub) => RUNNING.has(sub.status))) {
        await this.syncNow(laboratoryId);
        throw new ConflictException("This laboratory already has a plan. Reload the page to see it.");
      }
      for (const sub of existing.filter(({ status }) => STALLED.has(status))) {
        await this.stripe.delete(`/subscriptions/${sub.id}`);
      }
      const session = await this.stripe.post<StripeSession>("/checkout/sessions", {
        mode: "subscription",
        customer,
        client_reference_id: laboratoryId,
        line_items: [{ quantity: 1, price_data: await this.priceData(plan) }],
        subscription_data: {
          metadata: { laboratoryId },
          trial_period_days: own.trialEndsAt ? undefined : TRIAL_DAYS,
        },
        ...this.pageOptions(),
      });
      return this.urlOf(session);
    });
  }

  /** Opens Stripe's page for the one starter pack a laboratory may buy. */
  startStarterPack(laboratoryId: string, email: string): Promise<{ url: string }> {
    return this.oneAtATime(laboratoryId, async () => {
      let own = await this.ownOrThrow(laboratoryId);
      const customer = await this.customer(own, email);
      // First close the page, then see whether it was paid: after that it
      // can't be, so forgetting it below loses nobody's money.
      await this.closeOpenSessions(customer, "payment");
      if (own.starterPackSessionId && !own.starterPackPaidAt) {
        await this.syncNow(laboratoryId);
        own = await this.ownOrThrow(laboratoryId);
      }
      if (own.starterPackPaidAt) throw new ConflictException("Each laboratory can buy the starter pack once.");
      const session = await this.stripe.post<StripeSession>("/checkout/sessions", {
        mode: "payment",
        customer,
        client_reference_id: laboratoryId,
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: STARTER_PACK.currency,
              unit_amount: STARTER_PACK.amountCents,
              product: await this.product("starter_pack", `GemLab OS starter pack, ${STARTER_PACK.certificates} certificates`),
            },
          },
        ],
        ...this.pageOptions(),
      });
      await this.prisma.subscription.update({ where: { laboratoryId }, data: { starterPackSessionId: session.id } });
      return this.urlOf(session);
    });
  }

  /** Moves a running plan. In the trial: any plan, nothing charged. Later:
   * only to a larger one, charging the difference for the rest of the month
   * now. (Moving down is refused, or the larger allowance could be used and
   * handed back in the same day.) */
  changePlan(laboratoryId: string, tier: PlanTier, freeNow: boolean) {
    return this.oneAtATime(laboratoryId, async () => {
      const own = await this.ownOrThrow(laboratoryId);
      const running = own.stripeCustomerId
        ? (await this.stripeSubscriptions(own.stripeCustomerId)).find((sub) => sub.id === own.stripeSubscriptionId)
        : undefined;
      if (!running || !["trialing", "active"].includes(running.status)) {
        throw new ConflictException("There is no running plan to change. Reload the page and choose a plan.");
      }
      const plan = await this.sellablePlan(tier);
      const from = this.tierOf(running);
      if (from === tier) throw new BadRequestException("The laboratory is already on this plan.");
      const inTrial = running.status === "trialing";
      if (inTrial !== freeNow) {
        await this.syncNow(laboratoryId);
        throw new ConflictException("Your free days have ended since you opened this page. Reload it to see the price.");
      }
      if (!inTrial && (!from || TIER_ORDER.indexOf(tier) < TIER_ORDER.indexOf(from))) {
        throw new BadRequestException("Moving to a smaller plan isn't possible here yet. Please contact us.");
      }
      try {
        await this.stripe.post(`/subscriptions/${running.id}`, {
          items: [{ id: running.items.data[0].id, price_data: await this.priceData(plan) }],
          proration_behavior: inTrial ? "none" : "always_invoice",
          // The larger plan starts only if the card is accepted.
          payment_behavior: "error_if_incomplete",
        });
      } catch (error) {
        if (error instanceof StripeError && error.stripeStatus === 402) {
          throw new BadRequestException("The card was refused, so the plan has not changed. Check the card and try again.");
        }
        throw error;
      }
      await this.syncNow(laboratoryId);
    });
  }

  /** Stripe's page for the card, past bills and cancelling. */
  async openPortal(laboratoryId: string): Promise<{ url: string }> {
    if (!this.config.enabled) throw new NotFoundException();
    // Open to everyone who has ever paid, so cancelling is never out of reach.
    const own = await this.prisma.subscription.findUnique({ where: { laboratoryId } });
    if (!own?.stripeCustomerId) throw new BadRequestException("There is nothing to manage yet. Choose a plan first.");
    const { url } = await this.stripe.post<{ url: string }>("/billing_portal/sessions", {
      customer: own.stripeCustomerId,
      configuration: await this.portal(),
      return_url: `${this.config.appBase}/dashboard/billing?from=payment`,
    });
    return { url };
  }

  /** Runs `work` only if no card is charged for this laboratory, and makes
   * sure no page is left open on which that could still start. */
  whileNotPaying<T>(laboratoryId: string, work: () => Promise<T>): Promise<T> {
    return this.oneAtATime(laboratoryId, async () => {
      const read = () => this.prisma.subscription.findUnique({ where: { laboratoryId } });
      let own = await read();
      if (this.config.enabled && own?.stripeCustomerId) {
        try {
          await this.closeOpenSessions(own.stripeCustomerId, "subscription");
          await this.closeOpenSessions(own.stripeCustomerId, "payment");
          await this.syncNow(laboratoryId);
        } catch (error) {
          this.logger.warn(`Laboratory ${laboratoryId} was not put on hold: its payments could not be settled`);
          if (error instanceof ConflictException) {
            throw new ConflictException("This laboratory is paying right now. Try again in half an hour.");
          }
          throw new ServiceUnavailableException("We couldn't ask Stripe whether this laboratory pays by card. Try again in a few minutes.");
        }
        own = await read();
      }
      if (own?.stripeSubscriptionId && !own.arrangedByHand && own.status !== SubscriptionStatus.CANCELLED) {
        throw new ConflictException("This laboratory pays by card. End its plan in Stripe first, then put it on hold.");
      }
      return work();
    });
  }

  sync(laboratoryId: string): Promise<void> {
    return this.oneAtATime(laboratoryId, () => this.syncNow(laboratoryId));
  }

  /** A signed notice from Stripe. Only whose it is matters. */
  async handleNotice(event: { data?: { object?: { customer?: unknown } } }): Promise<void> {
    const customer = event.data?.object?.customer;
    if (typeof customer !== "string") return;
    const own = await this.prisma.subscription.findUnique({ where: { stripeCustomerId: customer } });
    if (own) await this.sync(own.laboratoryId);
  }

  private async syncNow(laboratoryId: string): Promise<void> {
    const own = await this.prisma.subscription.findUnique({ where: { laboratoryId } });
    if (!own?.stripeCustomerId) return;

    if (own.starterPackSessionId && !own.starterPackPaidAt) {
      const session = await this.stripe.get<StripeSession>(`/checkout/sessions/${own.starterPackSessionId}`);
      if (session.payment_status === "paid") {
        // Conditional, so the certificates are added exactly once.
        const { count } = await this.prisma.subscription.updateMany({
          where: { laboratoryId, starterPackPaidAt: null },
          data: { starterPackPaidAt: new Date(), packCertificatesLeft: { increment: STARTER_PACK.certificates } },
        });
        if (count) await this.audit(laboratoryId, own.id, "subscription.starter-pack", { session: session.id });
      }
    }

    if (own.arrangedByHand) return this.endCardPlan(own.stripeCustomerId, laboratoryId);

    const all = await this.stripeSubscriptions(own.stripeCustomerId);
    const running = all.filter((sub) => RUNNING.has(sub.status) || STALLED.has(sub.status));
    if (running.length > 1) this.logger.error(`Laboratory ${laboratoryId} has ${running.length} running subscriptions`);
    const current = running[0] ?? all[0];
    if (!current) return;

    const tier = this.tierOf(current);
    const plan = tier && (await this.prisma.plan.findUnique({ where: { tier } }));
    if (!plan) {
      this.logger.error(`Subscription ${current.id} is for a product that is not a GemLab OS plan`);
      return;
    }
    const status = STATUS[current.status] ?? SubscriptionStatus.CANCELLED;
    // Conditional: the admin may have set a plan by hand while Stripe answered.
    const { count } = await this.prisma.subscription.updateMany({
      where: { laboratoryId, arrangedByHand: false },
      data: {
        planId: plan.id,
        status,
        stripeSubscriptionId: current.id,
        trialEndsAt: fromUnix(current.trial_end) ?? undefined,
        renewsAt: status === SubscriptionStatus.CANCELLED ? null : fromUnix(current.current_period_end),
        cancelAtPeriodEnd: current.cancel_at_period_end,
        cardPriceMonthly: (current.items.data[0].price.unit_amount ?? 0) / 100,
        cancelledAt: status === SubscriptionStatus.CANCELLED ? (fromUnix(current.canceled_at) ?? new Date()) : null,
      },
    });
    // Set by hand meanwhile: then this card plan must not go on beside it.
    if (count === 0) return this.endCardPlan(own.stripeCustomerId, laboratoryId);
    if (own.planId !== plan.id || own.status !== status) {
      await this.audit(laboratoryId, own.id, "subscription.card", { tier: plan.tier, status });
    }
  }

  /** A payment page that was still open when the admin set the plan by hand
   * may have been finished since. */
  private async endCardPlan(customer: string, laboratoryId: string): Promise<void> {
    for (const sub of await this.stripeSubscriptions(customer)) {
      if (!RUNNING.has(sub.status) && !STALLED.has(sub.status)) continue;
      await this.stripe.delete(`/subscriptions/${sub.id}`);
      this.logger.error(
        `Laboratory ${laboratoryId} has a plan set by hand, so its card plan ${sub.id} was ended. Refund it if it was charged.`,
      );
    }
  }

  private audit(laboratoryId: string, entityId: string, action: string, afterData: object) {
    return this.prisma.auditLog.create({
      data: { laboratoryId, action, entityType: "Subscription", entityId, afterData },
    });
  }

  private async ownOrThrow(laboratoryId: string): Promise<Subscription> {
    if (!this.config.enabled) throw new NotFoundException();
    const own = await this.prisma.subscription.findUnique({
      where: { laboratoryId },
      include: { laboratory: { select: { status: true, signedUpOnline: true } } },
    });
    if (!own || isArranged(own)) {
      throw new ConflictException("This laboratory's plan is arranged with us directly. Please contact us to change it.");
    }
    if (own.laboratory.signedUpOnline && own.laboratory.status !== LaboratoryStatus.ACTIVE) {
      throw new ConflictException(
        own.laboratory.status === LaboratoryStatus.SUSPENDED
          ? "This laboratory is on hold. Please contact us."
          : "We are still checking your laboratory. You can choose a plan once that is done.",
      );
    }
    return own;
  }

  private async customer(own: Subscription, email: string): Promise<string> {
    if (own.stripeCustomerId) return own.stripeCustomerId;
    const laboratory = await this.prisma.laboratory.findUniqueOrThrow({ where: { id: own.laboratoryId } });
    const { id } = await this.stripe.post<{ id: string }>("/customers", {
      name: laboratory.name,
      email,
      metadata: { laboratoryId: laboratory.id },
    });
    await this.prisma.subscription.update({ where: { id: own.id }, data: { stripeCustomerId: id } });
    return id;
  }

  /** Newest first. */
  private async stripeSubscriptions(customer: string): Promise<StripeSubscription[]> {
    const { data } = await this.stripe.get<StripeList<StripeSubscription>>("/subscriptions", {
      customer,
      status: "all",
      limit: 100,
    });
    return data.sort((a, b) => b.created - a.created);
  }

  /** An older payment page left open in another tab must not be paid too. */
  private async closeOpenSessions(customer: string, mode: "subscription" | "payment"): Promise<void> {
    const { data } = await this.stripe.get<StripeList<StripeSession & { mode: string }>>("/checkout/sessions", {
      customer,
      status: "open",
      limit: 100,
    });
    for (const session of data.filter((open) => open.mode === mode)) {
      try {
        await this.stripe.post(`/checkout/sessions/${session.id}/expire`);
      } catch (error) {
        if (!(error instanceof StripeError && error.stripeStatus === 400)) throw error;
        // Finished in the meantime, which the caller looks at next, or in the
        // middle of being paid: then nothing new may be opened beside it.
        const now = await this.stripe.get<StripeSession>(`/checkout/sessions/${session.id}`);
        if (now.status === "open") {
          throw new ConflictException("A payment is still open in another window. Finish it there, or wait half an hour.");
        }
      }
    }
  }

  private async sellablePlans() {
    const plans = await this.subscriptions.listPublicPlans();
    return plans.filter((plan) => TIER_ORDER.includes(plan.tier) && plan.priceMonthly);
  }

  private async sellablePlan(tier: PlanTier): Promise<Plan> {
    const plan = await this.prisma.plan.findUnique({ where: { tier } });
    if (!plan || !TIER_ORDER.includes(tier) || !plan.priceMonthly || Number(plan.priceMonthly) <= 0) {
      throw new BadRequestException("This plan can't be bought online.");
    }
    return plan;
  }

  /** The price is always the one in our own plans table. */
  private async priceData(plan: Plan): Promise<StripeParams> {
    return {
      currency: plan.currency.toLowerCase(),
      unit_amount: Math.round(Number(plan.priceMonthly) * 100),
      recurring: { interval: "month" },
      product: await this.product(plan.tier.toLowerCase(), `GemLab OS ${plan.name}`),
    };
  }

  private async product(key: string, name: string): Promise<string> {
    const id = `${PRODUCT_PREFIX}${key}`;
    if (this.knownProducts.has(id)) return id;
    try {
      await this.stripe.post("/products", { id, name });
    } catch (error) {
      if (!(error instanceof StripeError && error.stripeCode === "resource_already_exists")) throw error;
    }
    this.knownProducts.add(id);
    return id;
  }

  private tierOf(subscription: StripeSubscription): PlanTier | undefined {
    const product = subscription.items.data[0]?.price.product;
    return TIER_ORDER.find((tier) => product === `${PRODUCT_PREFIX}${tier.toLowerCase()}`);
  }

  private async portal(): Promise<string> {
    if (this.portalConfiguration) return this.portalConfiguration;
    const { data } = await this.stripe.get<StripeList<{ id: string; metadata: Record<string, string> }>>(
      "/billing_portal/configurations",
      { active: true, limit: 100 },
    );
    const found = data.find((item) => item.metadata.app === "gemlab");
    const { id } =
      found ??
      (await this.stripe.post<{ id: string }>("/billing_portal/configurations", {
        business_profile: { headline: "GemLab OS" },
        metadata: { app: "gemlab" },
        features: {
          invoice_history: { enabled: true },
          payment_method_update: { enabled: true },
          subscription_cancel: { enabled: true, mode: "at_period_end" },
        },
      }));
    return (this.portalConfiguration = id);
  }

  private pageOptions(): StripeParams {
    const page = `${this.config.appBase}/dashboard/billing`;
    return {
      // Cards only: they answer at once, so a thing is paid or it is not.
      payment_method_types: { 0: "card" },
      // Charge the price we show, not a converted one that moves each month.
      adaptive_pricing: { enabled: false },
      expires_at: Math.floor(Date.now() / 1000) + PAGE_LIFE_S,
      success_url: `${page}?from=payment`,
      cancel_url: page,
    };
  }

  private urlOf(session: StripeSession): { url: string } {
    if (!session.url) throw new StripeError(0, undefined);
    return { url: session.url };
  }

  private async oneAtATime<T>(laboratoryId: string, work: () => Promise<T>): Promise<T> {
    const before = this.queues.get(laboratoryId) ?? Promise.resolve();
    const run = before.then(work, work);
    const settled = run.catch(() => undefined);
    this.queues.set(laboratoryId, settled);
    try {
      return await run;
    } finally {
      if (this.queues.get(laboratoryId) === settled) this.queues.delete(laboratoryId);
    }
  }
}
