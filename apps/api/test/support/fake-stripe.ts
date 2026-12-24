import { createServer, IncomingMessage, Server } from "http";
import { AddressInfo } from "net";

type Row = Record<string, unknown> & { id: string };

/** A small stand-in for the Stripe calls GemLab OS makes. It keeps what the
 * design leans on: a fixed product id is made once, a payment page is open
 * until paid or expired, and a refused card answers 402. Test-only. */
export class FakeStripe {
  readonly calls: Array<{ method: string; path: string; form: URLSearchParams }> = [];
  readonly sessions = new Map<string, Row & { form: URLSearchParams }>();
  readonly subscriptions = new Map<string, Row>();
  private readonly products = new Set<string>();
  private next = 1;
  refuseCard = false;
  down = false;
  /** Keeps the list of subscriptions waiting until this settles. */
  holdSubscriptions: Promise<void> | null = null;
  /** Stripe refuses to close a page although it is still open. */
  refuseExpiring = false;
  /** Runs just before the next list of open pages is answered: a customer
   * finishing in another tab at the worst moment. */
  beforeListing: (() => void) | null = null;
  /** The same, after the list and before a page is closed. */
  beforeExpiring: (() => void) | null = null;
  private server: Server | null = null;

  constructor(private readonly key: string) {}

  /** What happens when the customer finishes the open payment page. */
  pay(sessionId: string): void {
    const session = this.sessions.get(sessionId);
    if (session?.status !== "open") throw new Error("This payment page is not open");
    Object.assign(session, { status: "complete", payment_status: "paid" });
    if (session.mode !== "subscription") return;
    const now = Math.floor(Date.now() / 1000);
    const days = Number(session.form.get("subscription_data[trial_period_days]") ?? 0);
    const id = `sub_${process.pid}_${Date.now()}_${this.next++}`;
    this.subscriptions.set(id, {
      id,
      customer: session.customer,
      status: days ? "trialing" : "active",
      created: now + this.next,
      trial_end: days ? now + days * 86400 : null,
      current_period_end: now + (days || 30) * 86400,
      cancel_at_period_end: false,
      canceled_at: null,
      items: { data: [this.item(session.form, "line_items[0]")] },
    });
  }

  latestSession = () => [...this.sessions.values()].at(-1)!;
  latestSubscription = () => [...this.subscriptions.values()].at(-1)!;

  async start(): Promise<string> {
    this.server = createServer((req, res) => {
      let raw = "";
      req.on("data", (chunk) => (raw += chunk));
      req.on("end", async () => {
        const [status, body] = await this.answer(req, raw);
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(body));
      });
    });
    await new Promise<void>((resolve) => this.server!.listen(0, "127.0.0.1", resolve));
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    this.server?.closeAllConnections();
    await new Promise((resolve) => this.server?.close(resolve));
  }

  private item(form: URLSearchParams, at: string) {
    return {
      id: "si_1",
      price: {
        product: form.get(`${at}[price_data][product]`),
        unit_amount: Number(form.get(`${at}[price_data][unit_amount]`)),
      },
    };
  }

  private async answer(req: IncomingMessage, raw: string): Promise<[number, unknown]> {
    const url = new URL(req.url!, "http://stripe");
    const path = url.pathname;
    const form = req.method === "GET" ? url.searchParams : new URLSearchParams(raw);
    this.calls.push({ method: req.method!, path, form });
    if (this.down) return [500, { error: { type: "api_error" } }];
    if (req.headers.authorization !== `Bearer ${this.key}`) return [401, { error: { type: "invalid_request_error" } }];
    const own = (rows: Iterable<Row>) => ({ data: [...rows].filter((row) => row.customer === form.get("customer")) });

    switch (`${req.method} ${path}`) {
      case "POST /customers":
        return [200, { id: `cus_${process.pid}_${Date.now()}_${this.next++}` }];
      case "POST /products": {
        const id = form.get("id")!;
        if (this.products.has(id)) return [400, { error: { code: "resource_already_exists" } }];
        this.products.add(id);
        return [200, { id }];
      }
      case "GET /subscriptions":
        if (this.holdSubscriptions) await this.holdSubscriptions;
        return [200, own(this.subscriptions.values())];
      case "GET /checkout/sessions":
        this.beforeListing?.();
        this.beforeListing = null;
        return [200, { data: own(this.sessions.values()).data.filter((row) => row.status === form.get("status")) }];
      case "POST /checkout/sessions": {
        const id = `cs_test_${process.pid}_${Date.now()}_${this.next++}`;
        const session = {
          id,
          mode: form.get("mode"),
          customer: form.get("customer"),
          url: `https://checkout.stripe.test/${id}`,
          status: "open",
          payment_status: "unpaid",
        };
        this.sessions.set(id, { ...session, form });
        return [200, session];
      }
      case "GET /billing_portal/configurations":
        return [200, { data: [] }];
      case "POST /billing_portal/configurations":
        return [200, { id: "bpc_1" }];
      case "POST /billing_portal/sessions":
        return [200, { url: "https://billing.stripe.test/1" }];
    }

    const session = this.sessions.get(path.split("/")[3] ?? "");
    if (path.startsWith("/checkout/sessions/") && session) {
      if (path.endsWith("/expire")) {
        this.beforeExpiring?.();
        this.beforeExpiring = null;
        if (session.status !== "open" || this.refuseExpiring) return [400, { error: { type: "invalid_request_error" } }];
        session.status = "expired";
      }
      return [200, { id: session.id, status: session.status, payment_status: session.payment_status }];
    }
    const subscription = this.subscriptions.get(path.split("/")[2] ?? "");
    if (path.startsWith("/subscriptions/") && subscription) {
      if (req.method === "DELETE") return [200, Object.assign(subscription, { status: "canceled" })];
      if (this.refuseCard) return [402, { error: { type: "card_error", code: "card_declined" } }];
      subscription.items = { data: [this.item(form, "items[0]")] };
      return [200, subscription];
    }
    return [404, { error: { code: "resource_missing" } }];
  }
}
