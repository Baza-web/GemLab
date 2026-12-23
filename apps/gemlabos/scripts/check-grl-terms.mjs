#!/usr/bin/env node
// Minimal, dependency-free regression check for the GRL Terms & Limitation
// text ported into grlBranding.ts: the corrected text must reference GRL's
// own lab (not the other lab name it used to say before the owner's
// correction) anywhere it appears on a certificate. Run via `pnpm run
// test:grl-terms`. This has no test runner (jest/vitest) to hook into in
// this app yet, so it reads the source file as text rather than importing
// the module — still a real, repeatable assertion, just not framework-based.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const file = path.join(here, "..", "src", "app", "dashboard", "certificates", "preview", "grlBranding.ts");
const source = readFileSync(file, "utf8");

const failures = [];

if (!source.includes("Gem Research Lab")) {
  failures.push("Expected grlBranding.ts to contain 'Gem Research Lab' somewhere in the GRL_TERMS text.");
}

if (/emteem/i.test(source)) {
  failures.push("Found 'Emteem' (the old, superseded lab name) in grlBranding.ts — the owner's correction must be applied.");
}

// Belt-and-braces: the Caution paragraph specifically must say GRL's own
// lab, since that's the exact sentence the correction targeted.
const cautionMatch = source.match(/Caution[^"]*?that the gemstone is (actually )?within ([^."]*)/i);
if (!cautionMatch) {
  failures.push("Could not find the Caution paragraph's '...within <lab>...' clause to check at all.");
} else if (!/Gem Research Lab/i.test(cautionMatch[2])) {
  failures.push(`Caution paragraph names an unexpected lab: "${cautionMatch[2].trim()}"`);
}

if (failures.length > 0) {
  console.error("FAILED: GRL terms text check\n" + failures.map((f) => ` - ${f}`).join("\n"));
  process.exit(1);
}

console.log("OK: GRL terms text contains 'Gem Research Lab' and no reference to the old lab name.");
