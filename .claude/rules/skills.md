# Installed skills

Third-party skills picked for this project by the Skill Agent. Use each one when its moment comes, without being asked:

- `karpathy-guidelines`: before writing or changing code, to keep changes small, simple and checked.
- `diagnosing-bugs`: when something is broken, failing or slow: reproduce first, then fix.
- `security-audit`: for security questions and before shipping a change to login, roles, payments or customer data. Full audits only when asked: they start many agents.
- `marketplace-rbac-audit`: when adding a role, page, route, export or status change: check who may do it, on the server.
- `postgres-best-practices`: when writing or reviewing queries, indexes or schema changes. The project's own migration steps still apply.
- `docker-development`: before editing a Dockerfile or docker-compose file.
- `frontend-design`: when designing a new page or reshaping an existing one.
- `emil-design-eng`: when polishing interaction details and motion.
- `break-ui`: before calling a screen done: test it with long names, empty lists and huge numbers.

- This project's own CLAUDE.md, design system and skills win wherever they disagree with one of these.
- Do not edit these skill folders by hand, and do not install a skill straight from a link. New skills go through the
  Skill Agent (`agency-agents-by-BazaAuraLab/.claude/skills/skill-agent`), which scans them first.

# Checked outside services

Use these when a feature needs such data; do not add one just because it is listed. Call from the server, keep the last
good answer, and never send customer details beyond what the line below says.

- **currency-api**: Daily exchange rates with LKR, plus gold (`xau`, per troy ounce; 31.1035 g). Free, no key, CC0. `https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.min.json`; if it fails, `https://latest.currency-api.pages.dev/v1/currencies/usd.min.json`. Fetch once a day and show the date. A guide price, not a bank or dealer rate: never post it to the accounts without a person's yes.
- **open.er-api.com**: Daily exchange rates with LKR, no gold. Free, no key, business use allowed. Pages showing its rates must link "Rates By Exchange Rate API" to https://www.exchangerate-api.com; do not pass the data on. `https://open.er-api.com/v6/latest/USD`. Fetch once a day and show the date. A guide price, not a bank or dealer rate: never post it to the accounts without a person's yes.
- **pwned-passwords** (not tried yet: call it once before building on it): Tells if a new password is already in a known leak. Free, no key. On the server, hash it with SHA-1, send only the first 5 characters of the hash to `https://api.pwnedpasswords.com/range/{first5}` and compare the rest yourself. Never send the password or the full hash. If the service is down, let the person continue.
