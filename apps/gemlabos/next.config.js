const path = require("path");

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // The production Docker image (see ./Dockerfile, DEPLOY.md) sets
  // NEXT_OUTPUT=standalone to get a self-contained server bundle — a small
  // runtime image with no node_modules install. Local `next dev` /
  // `next build` / `next start` are unaffected (variable unset).
  ...(process.env.NEXT_OUTPUT === "standalone"
    ? {
        output: "standalone",
        // Trace from the monorepo root so workspace packages are bundled.
        experimental: { outputFileTracingRoot: path.join(__dirname, "../../") },
      }
    : {}),
  // Don't advertise the framework in a response header.
  poweredByHeader: false,
};

module.exports = nextConfig;
