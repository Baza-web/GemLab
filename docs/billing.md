# Sign-up and card payment

A laboratory signs up on the staff app (`/signup`), chooses a plan on
`/dashboard/billing` and pays by card on Stripe's own page. Card details never
reach our servers. **Off by default.**

| What | How it works |
|---|---|
| Free trial | 14 days, one per laboratory. The card is given at the start and charged when the days end, unless cancelled. |
| Plans | Starter, Professional and Business, at the price in the `plans` table. Enterprise is agreed with a person. |
| Starter pack | 5 certificates for $1, once per laboratory. They don't expire and don't count towards a plan's month. |
| Changing plan | In the trial, any plan and nothing charged. Later, only to a larger one: the difference for the rest of the period is charged at once. |
| Cancelling, card, bills | Stripe's customer page. Cancelling takes effect at the end of the paid (or free) period. |
| Failed payment | `PAST_DUE`: work goes on while Stripe retries. When Stripe ends the subscription, new certificates stop. |

Stripe decides what has been paid. A return from the payment page and every
notice lead to the same step (`BillingService.sync`), which reads the current
state from Stripe. Laboratories whose plan the platform admin set by hand have
no Stripe customer and are never touched by any of this.

## Settings

| Setting | Meaning |
|---|---|
| `BILLING_ENABLED` | `true` opens sign-up and payment |
| `STRIPE_SECRET_KEY` | a test key (`sk_test_…`) or a live one |
| `BILLING_LIVE_PAYMENTS` | must also be `true` before a live key is used; without it a live key keeps everything off |
| `STRIPE_WEBHOOK_SECRET` | the signing secret of the notice address below |

In Stripe, add the notice address `https://<API_HOST>/api/v1/public/stripe-webhook`
for `checkout.session.completed`, `customer.subscription.*` and `invoice.*`.

## Before real payments

- [ ] The Stripe account's business and bank details are complete, and the name
      on card statements is one GemLog OS customers know.
- [ ] Stripe, Billing settings: a reminder e-mail before a trial ends, failed
      payments retried, then the subscription cancelled.
- [ ] Terms, a refund rule, a privacy notice and a contact address are published
      and linked from the sign-up page.
- [ ] The owner has decided whether someone checks a new laboratory before its
      first certificate. Today anyone who pays can issue under the name they
      typed, and it verifies on our site.
- [ ] The owner has paid once with a test card on Stripe's real page.
- [ ] A way to reset a forgotten password, and confirmation of the e-mail
      address: neither exists yet.
- [ ] The sales-site checklist (`docs/sales-site.md`).
