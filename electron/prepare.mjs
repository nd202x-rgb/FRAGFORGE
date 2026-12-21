import { cpSync, rmSync, mkdirSync, existsSync, writeFileSync } from "fs";
import path from "path";

const root = process.cwd();
const out = path.join(root, "dist-app");

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

// Next standalone server bundle
cpSync(path.join(root, ".next", "standalone"), out, { recursive: true });

// static assets standalone doesn't include
cpSync(path.join(root, "public"), path.join(out, "public"), { recursive: true });
cpSync(
  path.join(root, ".next", "static"),
  path.join(out, ".next", "static"),
  { recursive: true },
);

// Never silently embed a working development/operations database in a distributable
// installer: it can contain customer PII, session digests and private supplier
// economics. A deliberately reviewed seed bundle may be included only when the owner
// explicitly opts in for that build.
if (process.env.FRAGFORGE_PACKAGE_SEED_DATA === "true" && existsSync(path.join(root, "data"))) {
  cpSync(path.join(root, "data"), path.join(out, "data"), { recursive: true });
}

// Package only non-secret operational defaults. API keys, payment secrets,
// session secrets and encryption keys must never be baked into distributable
// plaintext. The laptop runtime creates protected local secrets automatically;
// owner-approved integration values can be supplied through environment
// variables or userData/fragforge-config.json at first-run configuration time.
const cfg = {};
for (const k of [
  "APP_BASE_URL",
  "ORDERS_FROM_EMAIL",
  "ADMIN_ORDER_EMAIL",
  "SHOP_PAYMENT_PROVIDER",
  "SHOP_CHECKOUT_ENABLED",
]) {
  if (process.env[k]) cfg[k] = process.env[k];
}
writeFileSync(
  path.join(root, "electron", "config.json"),
  JSON.stringify(cfg, null, 2),
);

console.log("dist-app ready:", Object.keys(cfg).length, "non-secret defaults packaged; no secrets or unreviewed working data baked");
