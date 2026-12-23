# The GemLog OS sales pages

Home, pricing and "Book a demo", in `apps/web/src/app/(marketing)`. They are
**drafts and off by default**. While they are off, `/` goes to the certificate
check, `/pricing` and `/demo` answer 404, and certificate checking works as
before.

## Turning them on

On the server, in GEM LABS' `.env`:

```
SALES_SITE_ENABLED=true
```

then `docker compose -f docker-compose.prod.yml up -d web`. No rebuild is
needed. Set it back to `false` and repeat to hide them again.

Search engines are told not to list the pages (`robots` in the marketing
`layout.tsx`). Remove that line as part of the launch, not before.

## Before launch

The owner approves the launch. Every one of these must be true first, because
the pages say so:

- [ ] A second laboratory can have its own logo, wording, signature and terms
      on every format. Today the finished layouts are Gem Research Lab
      Ceylon's; other laboratories get a plain one.
- [ ] Google Drive copies have been tested with a real Google account.
- [ ] The prices and allowances are confirmed (`docs/subscription-plans.md`).
      Starter has no price yet.
- [ ] Someone is told about a new demo request. Today requests are only
      stored: the platform admin reads them at `GET /platform/demo-requests`
      and marks them with `PATCH /platform/demo-requests/:id/handled`.
- [ ] There is a privacy notice, a contact address and a web address for
      GemLog OS.
- [ ] The staff and branch limits shown on the pricing page are enforced, and
      so are the features listed per plan (PVC cards, Google Drive copies,
      links to shops' systems). Today every plan can use all of them.

## Demo requests

`POST /public/demo-requests` accepts five an hour from one internet address and
drops anything that fills in the hidden "website" field. The API sees visitors'
own addresses only when `TRUST_PROXY` is right (DEPLOY.md).
