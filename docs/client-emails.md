# E-mails to clients

A laboratory can tell the client who submitted a stone that its certificate is
ready, and optionally that it has been dispatched. Off by default, per
laboratory.

Turning it on for a server: `DEPLOY.md`, "Turning on e-mails to clients".

## What the client receives

The laboratory's name, each certificate number with a short description of the
item, the issue date and the public check link. Never prices, internal notes,
the reason of a reported problem, or the note staff type when dispatching.
Replies go to the address the laboratory entered.

The client is the customer chosen when the sample was registered. If that was
left out, it can be added under **Samples** later; a wrong one can be corrected
until a certificate has been issued for that sample (`PUT /samples/:id/customer`,
recorded in the audit log). Without a client there is nobody to write to, and
**Issued Certificates** says so.

## Settings (per laboratory)

| Setting | Choices | Default |
|---|---|---|
| Switched on | needs a reply address and a server that is set up | off |
| Who | trade clients (every type but `INDIVIDUAL`), or all | trade |
| When "ready" goes out | after the certificate is checked, or at issue | checked |
| Also when dispatched | yes / no | no |

A client who asked to stop is switched off on their own record (Customers →
Edit). That is respected for automatic and manual messages alike.

## How a message is sent

1. Issue, check and dispatch queue a row (`client_emails`) after their own
   transaction has committed. A failure here can never undo or block the work
   on the certificate.
2. Certificates of the same client that are finished within
   `CLIENT_EMAIL_DELAY_MINUTES` (10) of each other join one message; it waits
   at most an hour and carries at most 50.
3. The worker takes due rows and checks everything again before sending: still
   switched on, client still active, reachable and in the chosen audience,
   certificate still valid, no open problem, not already announced as
   dispatched. What no longer holds is dropped; an automatic message older
   than seven days is not sent at all.
4. Temporary trouble is retried, eight attempts in all, with growing pauses.
   A message the service refuses outright fails at once. Every attempt carries
   the same idempotency key, so a lost answer does not cause a second e-mail.

`autoKey` (certificate + kind, unique) makes sure a certificate is announced
automatically at most once, whatever is pressed again afterwards. Staff can
send by hand: **Issued Certificates → E-mail**. That works for private clients
too, but not twice within a few minutes or endlessly in a day.

## Who may do what

| Action | Permission |
|---|---|
| See and change the settings, example, test | `laboratory:update` |
| See a certificate's client and e-mails | `customer:read` + `certificate:read` |
| Send by hand | `certificate:handle` + `customer:read` |
| Add or correct a sample's client | `sample:create` + `customer:read` |

`GET /issued-certificates` deliberately does not carry client names or
addresses: some roles may see certificates but not customers. The test message
can only go to the signed-in person's own address.

## Limits

- "Sent" means the e-mail service accepted the message. Bounces are not read
  back; they are visible in the service's own dashboard.
- If the server stops in the instant between committing a check and queueing
  the message, that message is not made up for. The row then shows no e-mail
  and staff can press Send.
- All laboratories on one server send from one address (with their own name in
  front). Sending from a laboratory's own domain is not built.
- One language (English).

## Tests

`src/client-email/*.spec.ts` and `test/client-email.e2e-spec.ts`, against
`test/support/fake-resend.ts`. No test sends a real e-mail. `RESEND_BASE_URL`
exists only for that stand-in and is ignored in production.
