# Which laboratories may use the system

Two switches, and either can say no:

1. **Here:** a laboratory whose status is `SUSPENDED`
   (`PATCH /api/v1/platform/laboratories/:id/suspend`).
2. **In the ERP:** the platform owner's list of clients, over all of the
   group's systems. Used only when `PLATFORM_ACCESS_URL` and
   `PLATFORM_ACCESS_KEY` are set.

`PlatformAccessService` checks both at sign-in and on every staff request, so
someone already signed in is stopped as well. The laboratory's records stay as
they are.

It does **not** cover:

- the public certificate check: issued certificates belong to the laboratory's
  customers and must always be verifiable;
- the Partner API: a shop can still read its own certificates and requests;
- the platform owner's own sign-in.

## The question

```
POST <PLATFORM_ACCESS_URL>/api/platform/access
Authorization: Bearer <PLATFORM_ACCESS_KEY>
{ "account": "<laboratory code>", "name": "<laboratory name>" }   →   { "allowed": true }
```

An answer is kept for five minutes, in memory. If the ERP doesn't answer within
three seconds, or refuses the key, the last answer stands and it is asked again
after 30 seconds. A laboratory never asked about is let in: a server that is
down must not close a laboratory. So after a restart of this API while the ERP
is down, a laboratory that is switched off **only in the ERP** can sign in until
the ERP answers again. Suspend it here as well if that matters.
