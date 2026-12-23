/**
 * Runs the in-repo fake Google server on a fixed port so the whole
 * feature can be walked through locally (API + GemlabOS + a browser)
 * without Google credentials:
 *
 *   FAKE_GOOGLE_PORT=4120 \
 *   FAKE_GOOGLE_REDIRECT_URI=http://localhost:4100/api/v1/drive-backup/oauth/callback \
 *   npx ts-node test/support/run-fake-google.ts
 *
 * then start the API with GOOGLE_ACCOUNTS_BASE_URL, GOOGLE_OAUTH2_BASE_URL
 * and GOOGLE_APIS_BASE_URL pointing at it, and GOOGLE_CLIENT_ID /
 * GOOGLE_CLIENT_SECRET set to the fake's values printed below.
 * See docs/drive-backup.md "Testing without Google".
 */
import { FakeGoogle } from "./fake-google";

async function main() {
  const fake = new FakeGoogle();
  const redirectUri = process.env.FAKE_GOOGLE_REDIRECT_URI;
  if (!redirectUri) {
    throw new Error("FAKE_GOOGLE_REDIRECT_URI is required");
  }
  await fake.start({ port: Number(process.env.FAKE_GOOGLE_PORT ?? 4120), redirectUri });
  // eslint-disable-next-line no-console
  console.log(
    JSON.stringify({ url: fake.url, clientId: fake.clientId, clientSecret: fake.clientSecret, redirectUri }, null, 2),
  );
}

main().catch((error) => {
  // eslint-disable-next-line no-console
  console.error(error);
  process.exit(1);
});
