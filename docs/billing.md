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
state from Stripe. A plan the platform admin sets by hand always wins: card
payment is then closed to that laboratory, and a card plan it still finishes on
an open page is ended. There is no way back to card payment for it without
clearing `arrangedByHand` in the database.

A laboratory that signs up can look around and prepare drafts. It can pay and
issue only after the platform owner approves it on `/admin` of the staff app,
because its certificates verify on our site under the name it typed. `/admin`
uses the Super Admin sign-in and lists every laboratory. The owner is told of a
new one by e-mail when `SIGNUP_NOTICE_EMAIL` is set, and the laboratory when it
is first approved. "On hold" and "Don't approve" are the `SUSPENDED` of
`docs/platform-access.md`. It is refused while a card is being charged, since
nobody there could cancel any more, and closes payment pages that are open. The
older `PATCH /platform/laboratories/:id/suspend` and the ERP's list do neither:
end a card plan in Stripe before using them. While Stripe doesn't answer, a
laboratory that ever opened a payment page can only be held with the older route.

## Settings

| Setting | Meaning |
|---|---|
| `BILLING_ENABLED` | `true` opens sign-up and payment |
| `STRIPE_SECRET_KEY` | a test key (`sk_test_…`) or a live one |
| `BILLING_LIVE_PAYMENTS` | must also be `true` before a live key is used; without it a live key keeps everything off |
| `STRIPE_WEBHOOK_SECRET` | the signing secret of the notice address below |

In Stripe, add the notice address `https://<API_HOST>/api/v1/public/stripe-webhook`
for `checkout.session.completed`, `customer.subscription.*` and `invoice.*`.

## Switching off, going back, going live

- **Switching off with paying customers:** Stripe goes on charging, and they
  can't cancel on our site meanwhile. End or pause their plans in Stripe first.
  Payment pages already open stay open for half an hour: wait that long before
  putting anyone on hold.
- **Going back to the version before this one** after an online sign-up: the
  platform admin's list of laboratories fails, because that version doesn't know
  the new states. Issuing works.
- **From test to live:** test customers don't exist for a live key. Delete the
  test laboratories first, or empty the `stripe…`, `trialEndsAt` and
  `starterPack…` columns of their subscriptions.

## Before real payments

- [ ] The Stripe account's business and bank details are complete, and the name
      on card statements is one GemLab OS customers know.
- [ ] Stripe, Billing settings: a reminder e-mail before a trial ends, failed
      payments retried, then the subscription cancelled.
- [ ] Terms, a refund rule, a privacy notice and a contact address are published
      and linked from the sign-up page.
- [ ] `SIGNUP_NOTICE_EMAIL` is set, and a test sign-up reached it.
- [ ] The owner has paid once with a test card on Stripe's real page.
- [ ] E-mail works on the server (`docs/client-emails.md`): forgotten passwords
      need it. The address typed at sign-up is not confirmed yet.
- [ ] The sales-site checklist (`docs/sales-site.md`).
