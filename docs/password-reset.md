# Forgot password

For laboratory staff, on the staff app: `/forgot-password` asks for an e-mail
address, `/reset-password#<token>` sets the new password.

- The answer never says whether an address is known.
- One e-mail holds a link for every laboratory the address belongs to, with its
  sign-in name.
- A link works once, for one hour. The database keeps only its hash. At most
  three an hour go to one account.
- A new password ends every sign-in from before it (`User.passwordChangedAt`,
  checked by `JwtTenantStrategy`).
- Suspended laboratories and inactive staff get nothing.

It uses the e-mail service of `docs/client-emails.md` (`RESEND_API_KEY`,
`CLIENT_EMAIL_FROM`) and `GEMLABOS_BASE_URL`. Without them the page says that
e-mails can't be sent. The platform owner's own password is reset on the server:
`gemlab-bootstrap reset-password` (DEPLOY.md).
