/* eslint-disable no-console */
/**
 * Production first-run / maintenance command (DEPLOY.md, "Create the first
 * accounts"). Inside the API container it is installed as `gemlab-bootstrap`:
 *
 *   gemlab-bootstrap            first run: reference data + the first Super
 *                               Admin and the first GRL Owner (asks for
 *                               each e-mail and password; nothing is echoed)
 *   gemlab-bootstrap sync       reference data only (plans, permission
 *                               catalogue, GRL + its built-in roles) — safe
 *                               to repeat; the container runs it on every
 *                               start so an update's new permissions arrive
 *   gemlab-bootstrap status     what exists (counts and e-mails, no secrets)
 *   gemlab-bootstrap reset-password
 *                               set a new password on an existing account
 *
 * Rules this file keeps (security review, DEPLOY.md "Security"):
 *  - no default, generated or well-known password is ever written;
 *  - a password is never printed, logged, or accepted as a CLI argument
 *    (arguments are visible in `ps` and shell history) — only a hidden
 *    prompt or, for automation, an environment variable;
 *  - an account that already exists is never modified by `init`/`sync`
 *    (idempotent: running it twice changes nothing the second time).
 *
 * Reference data itself lives in ./seed.ts (single source of truth, shared
 * with local development) — this file only decides *which accounts* to
 * pass to it.
 */
import * as readline from "readline";
import * as argon2 from "argon2";
import { prisma, seed, SeedAccount } from "./seed";

const GRL_SLUG = "gem-research-lab-ceylon";
const MIN_PASSWORD_LENGTH = 12;

/** Passwords that have appeared in this repository, its docs or its tests,
 * plus the usual suspects. Compared case-insensitively. */
const KNOWN_PASSWORDS = new Set(
  [
    "ChangeMe123!",
    "LabPassword1!",
    "password",
    "password123",
    "password1234",
    "passw0rd1234",
    "123456789012",
    "1234567890123",
    "qwertyuiop12",
    "admin1234567",
    "administrator",
    "gemlab123456",
    "gemlabgemlab",
    "letmein12345",
    "welcome12345",
  ].map((p) => p.toLowerCase()),
);

class UsageError extends Error {}

function normaliseEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

function assertEmail(label: string, email: string): void {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new UsageError(`${label}: that does not look like an e-mail address.`);
  }
}

/** Returns a human-readable problem, or null when the password is acceptable. */
function passwordProblem(password: string, email: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `it must be at least ${MIN_PASSWORD_LENGTH} characters long`;
  }
  if (password.length > 200) {
    return "it must be at most 200 characters long";
  }
  if (KNOWN_PASSWORDS.has(password.toLowerCase())) {
    return "it is a well-known/default password";
  }
  if (new Set(password).size < 5) {
    return "it repeats the same few characters";
  }
  // "owner@lab.example" + "owner2026" is a guess, not a password: whatever
  // is left once the e-mail's own words are removed must still be long.
  const lower = password.toLowerCase();
  const localPart = email.split("@")[0] ?? "";
  const withoutEmail = lower.split(email).join("").split(localPart).join("");
  if (withoutEmail.length < 8) {
    return "it is little more than the e-mail address";
  }
  return null;
}

const interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY);

function ask(question: string): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });
}

/** Reads one line without echoing it. Only ever called on a real terminal. */
function askHidden(question: string): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  let muted = false;
  // readline has no public "don't echo" switch; overriding its output hook
  // is the long-standing way to read a secret without a dependency.
  (rl as unknown as { _writeToOutput: (text: string) => void })._writeToOutput = (text: string) => {
    if (!muted) process.stdout.write(text);
  };
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write("\n");
      resolve(answer);
    });
    muted = true;
  });
}

async function promptEmail(label: string): Promise<string> {
  for (;;) {
    const email = normaliseEmail(await ask(`${label} e-mail: `));
    try {
      assertEmail(label, email);
      return email;
    } catch (error) {
      console.log(`  ${(error as Error).message}`);
    }
  }
}

async function promptNewPassword(label: string, email: string): Promise<string> {
  for (;;) {
    const first = await askHidden(`${label} password (min ${MIN_PASSWORD_LENGTH} characters, nothing is shown while you type): `);
    const problem = passwordProblem(first, email);
    if (problem) {
      console.log(`  That password cannot be used: ${problem}. Try again.`);
      continue;
    }
    const second = await askHidden(`${label} password again: `);
    if (first !== second) {
      console.log("  The two entries did not match. Try again.");
      continue;
    }
    return first;
  }
}

/** Reads an account from BOOTSTRAP_<PREFIX>_EMAIL / _PASSWORD (automation
 * path — CI and scripted installs). Returns null when neither is set. */
function accountFromEnv(prefix: string, label: string): SeedAccount | null {
  const rawEmail = process.env[`BOOTSTRAP_${prefix}_EMAIL`];
  const password = process.env[`BOOTSTRAP_${prefix}_PASSWORD`];
  if (!rawEmail && !password) return null;
  if (!rawEmail || !password) {
    throw new UsageError(`${label}: set both BOOTSTRAP_${prefix}_EMAIL and BOOTSTRAP_${prefix}_PASSWORD, or neither.`);
  }
  const email = normaliseEmail(rawEmail);
  assertEmail(label, email);
  const problem = passwordProblem(password, email);
  if (problem) {
    throw new UsageError(`${label}: the password in BOOTSTRAP_${prefix}_PASSWORD cannot be used: ${problem}.`);
  }
  return { email, password };
}

async function currentState() {
  const platformAdmins = await prisma.platformUser.findMany({
    select: { email: true, isActive: true },
    orderBy: { createdAt: "asc" },
  });
  const laboratory = await prisma.laboratory.findUnique({
    where: { slug: GRL_SLUG },
    select: { id: true, name: true, slug: true, status: true, certificateNumberPrefix: true },
  });
  const owners = laboratory
    ? await prisma.user.findMany({
        where: { laboratoryId: laboratory.id, userRoles: { some: { role: { key: "LABORATORY_OWNER" } } } },
        select: { email: true, isActive: true },
        orderBy: { email: "asc" },
      })
    : [];
  return { platformAdmins, laboratory, owners };
}

function describeAccounts(accounts: Array<{ email: string; isActive: boolean }>): string {
  if (accounts.length === 0) return "none yet";
  return accounts.map((a) => (a.isActive ? a.email : `${a.email} (deactivated)`)).join(", ");
}

async function printStatus(): Promise<void> {
  const state = await currentState();
  console.log("");
  console.log("Current state");
  console.log(`  Super Admin accounts : ${describeAccounts(state.platformAdmins)}`);
  if (state.laboratory) {
    console.log(
      `  Laboratory           : ${state.laboratory.name} [${state.laboratory.status}], ` +
        `certificate prefix "${state.laboratory.certificateNumberPrefix}"`,
    );
    console.log(`  Laboratory login name: ${state.laboratory.slug}`);
  } else {
    console.log("  Laboratory           : not created yet");
  }
  console.log(`  GRL Owner accounts   : ${describeAccounts(state.owners)}`);
  console.log("");
}

async function commandSync(): Promise<void> {
  await seed({});
  console.log("Reference data is up to date (plans, permissions, GRL laboratory and its built-in roles).");
}

async function commandInit(): Promise<void> {
  // Reference data first, so the laboratory exists before we look for owners.
  await seed({});
  const state = await currentState();

  let platformAdmin = accountFromEnv("PLATFORM_ADMIN", "Super Admin");
  let grlOwner = accountFromEnv("GRL_OWNER", "GRL Owner");

  if (!platformAdmin && state.platformAdmins.length === 0) {
    if (!interactive) {
      throw new UsageError(
        "No Super Admin exists yet and there is no terminal to ask on. Run this command from an interactive " +
          "shell, or set BOOTSTRAP_PLATFORM_ADMIN_EMAIL and BOOTSTRAP_PLATFORM_ADMIN_PASSWORD.",
      );
    }
    console.log("");
    console.log("Super Admin — the platform owner's own login (Baza Group). Manages laboratories; not used day to day.");
    const email = await promptEmail("Super Admin");
    platformAdmin = { email, password: await promptNewPassword("Super Admin", email) };
  }

  if (!grlOwner && state.owners.length === 0) {
    if (!interactive) {
      throw new UsageError(
        "The laboratory has no Owner yet and there is no terminal to ask on. Run this command from an interactive " +
          "shell, or set BOOTSTRAP_GRL_OWNER_EMAIL and BOOTSTRAP_GRL_OWNER_PASSWORD.",
      );
    }
    console.log("");
    console.log("GRL Owner — the first staff login for Gem Research Lab Ceylon in GemlabOS (full access to the lab).");
    const email = await promptEmail("GRL Owner");
    grlOwner = { email, password: await promptNewPassword("GRL Owner", email) };
  }

  if (platformAdmin && grlOwner && platformAdmin.password === grlOwner.password) {
    throw new UsageError("The Super Admin and the GRL Owner must not share one password. Nothing was created.");
  }

  const creatingAdmin = platformAdmin && !state.platformAdmins.some((a) => a.email === platformAdmin!.email);
  const creatingOwner = grlOwner && !state.owners.some((a) => a.email === grlOwner!.email);

  // An e-mail that already belongs to a non-Owner user of the laboratory
  // would be silently promoted to Owner by the seed's upsert — refuse.
  if (creatingOwner && state.laboratory) {
    const existing = await prisma.user.findUnique({
      where: { laboratoryId_email: { laboratoryId: state.laboratory.id, email: grlOwner!.email } },
      select: { id: true },
    });
    if (existing) {
      throw new UsageError(
        `${grlOwner!.email} is already a (non-Owner) user of the laboratory; this command will not change an existing account.`,
      );
    }
  }

  await seed({
    platformAdmin: creatingAdmin ? platformAdmin! : undefined,
    grlOwner: creatingOwner ? grlOwner! : undefined,
  });

  console.log("");
  if (creatingAdmin) console.log(`Created Super Admin ${platformAdmin!.email}.`);
  else if (platformAdmin) console.log(`Super Admin ${platformAdmin.email} already existed - left unchanged.`);
  if (creatingOwner) console.log(`Created GRL Owner ${grlOwner!.email}.`);
  else if (grlOwner) console.log(`GRL Owner ${grlOwner.email} already existed - left unchanged.`);
  if (!creatingAdmin && !creatingOwner) console.log("No account was created (they already exist).");

  await printStatus();
  console.log("Sign in to GemlabOS with:  Laboratory = " + GRL_SLUG + ", the GRL Owner e-mail, and the password you chose.");
  console.log("Passwords are stored only as argon2 hashes - keep your own copy somewhere safe.");
}

async function commandResetPassword(): Promise<void> {
  if (!interactive) {
    throw new UsageError("reset-password asks for the new password on a terminal; run it from an interactive shell.");
  }
  console.log("Reset a password. Nothing is shown while you type the new password.");
  const kind = (await ask("Which account?  1 = Super Admin   2 = a laboratory user (e.g. the GRL Owner)  [1/2]: ")).trim();

  if (kind === "1") {
    const email = await promptEmail("Super Admin");
    const user = await prisma.platformUser.findUnique({ where: { email }, select: { id: true } });
    if (!user) throw new UsageError(`No Super Admin account with e-mail ${email}.`);
    const password = await promptNewPassword("New", email);
    await prisma.platformUser.update({ where: { id: user.id }, data: { passwordHash: await argon2.hash(password) } });
    console.log(`Password changed for Super Admin ${email}.`);
    return;
  }

  if (kind === "2") {
    const slugInput = await ask(`Laboratory login name [${GRL_SLUG}]: `);
    const slug = slugInput || GRL_SLUG;
    const laboratory = await prisma.laboratory.findUnique({ where: { slug }, select: { id: true } });
    if (!laboratory) throw new UsageError(`No laboratory with login name "${slug}".`);
    const email = await promptEmail("User");
    const user = await prisma.user.findUnique({
      where: { laboratoryId_email: { laboratoryId: laboratory.id, email } },
      select: { id: true },
    });
    if (!user) throw new UsageError(`No user ${email} in laboratory "${slug}".`);
    const password = await promptNewPassword("New", email);
    await prisma.user.update({
      where: { id: user.id },
      // The date ends every sign-in made with the old password.
      data: { passwordHash: await argon2.hash(password), passwordChangedAt: new Date() },
    });
    console.log(`Password changed for ${email} (${slug}).`);
    return;
  }

  throw new UsageError('Please answer "1" or "2". Nothing was changed.');
}

async function run(): Promise<void> {
  const [command = "init", ...rest] = process.argv.slice(2);
  if (rest.length > 0) {
    throw new UsageError("This command takes no further arguments (never pass a password on the command line).");
  }
  switch (command) {
    case "init":
      return commandInit();
    case "sync":
      return commandSync();
    case "status":
      return printStatus();
    case "reset-password":
      return commandResetPassword();
    default:
      throw new UsageError(`Unknown command "${command}". Use: init (default) | sync | status | reset-password`);
  }
}

run()
  .then(async () => {
    await prisma.$disconnect();
    process.exit(0);
  })
  .catch(async (error: unknown) => {
    // Never dump the options object or environment here — only the message.
    if (error instanceof UsageError) {
      console.error(`\ngemlab-bootstrap: ${error.message}`);
    } else {
      console.error(`\ngemlab-bootstrap failed: ${(error as Error).message ?? error}`);
    }
    await prisma.$disconnect().catch(() => undefined);
    process.exit(1);
  });
