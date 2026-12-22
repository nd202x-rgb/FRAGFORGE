import { mkdtempSync, readdirSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const node = process.execPath;

function run(command, args, env = {}) {
  const result = spawnSync(command, args, {
    cwd: repo,
    env: { ...process.env, ...env },
    stdio: "inherit",
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

run(node, ["--test", "tests/shop/commerce-foundation.test.ts"]);

const compileDir = mkdtempSync(path.join(tmpdir(), "fragforge-commerce-compile-"));
symlinkSync(path.join(repo, "node_modules"), path.join(compileDir, "node_modules"), "junction");
const shopSources = readdirSync(path.join(repo, "src/lib/shop"))
  .filter((file) => file.endsWith(".ts"))
  .map((file) => `src/lib/shop/${file}`);
const paymentSources = readdirSync(path.join(repo, "src/lib/shop/payments"))
  .filter((file) => file.endsWith(".ts"))
  .map((file) => `src/lib/shop/payments/${file}`);
run(
  process.platform === "win32" ? "npx.cmd" : "npx",
  [
    "tsc",
    "src/lib/db.ts",
    "src/lib/auth.ts",
    ...shopSources,
    ...paymentSources,
    "src/lib/suppliers/aliexpress.ts",
    "src/lib/suppliers/aliexpress-media.ts",
    "src/lib/gopro.ts",
    "src/lib/http-body.ts",
    "src/lib/http-upload.ts",
    "src/lib/media-validation.ts",
    "src/lib/chat-media.ts",
    "--outDir",
    compileDir,
    "--module",
    "commonjs",
    "--target",
    "es2022",
    "--moduleResolution",
    "node",
    "--esModuleInterop",
    "--skipLibCheck",
    "--strict",
    "--types",
    "node",
    "--rootDir",
    "src",
    "--pretty",
    "false",
  ],
);

const dbDirectory = mkdtempSync(path.join(tmpdir(), "fragforge-commerce-db-"));
run(
  node,
  ["--conditions=react-server", "--test", "tests/shop/commerce-integration.test.mjs"],
  {
    SHOP_COMPILED_DIR: compileDir,
    FRAGFORGE_DB_PATH: path.join(dbDirectory, "commerce-test.db"),
    ADMIN_ORDER_EMAIL: "orders@example.com",
    SHOP_DATA_ENCRYPTION_KEY: "00".repeat(32),
  },
);

const supplierDbDirectory = mkdtempSync(path.join(tmpdir(), "fragforge-supplier-db-"));
run(
  node,
  ["--conditions=react-server", "--test", "tests/shop/supplier-import-integration.test.mjs"],
  {
    SHOP_COMPILED_DIR: compileDir,
    FRAGFORGE_DB_PATH: path.join(supplierDbDirectory, "supplier-import-test.db"),
    SHOP_DATA_ENCRYPTION_KEY: "00".repeat(32),
  },
);

const storefrontDbDirectory = mkdtempSync(path.join(tmpdir(), "fragforge-storefront-db-"));
run(
  node,
  ["--conditions=react-server", "--test", "tests/shop/storefront-integration.test.mjs"],
  {
    SHOP_COMPILED_DIR: compileDir,
    FRAGFORGE_DB_PATH: path.join(storefrontDbDirectory, "storefront-test.db"),
    SHOP_DATA_ENCRYPTION_KEY: "00".repeat(32),
  },
);

const fulfillmentDbDirectory = mkdtempSync(path.join(tmpdir(), "fragforge-fulfillment-db-"));
run(
  node,
  ["--conditions=react-server", "--test", "tests/shop/orders-fulfillment-integration.test.mjs"],
  {
    SHOP_COMPILED_DIR: compileDir,
    FRAGFORGE_DB_PATH: path.join(fulfillmentDbDirectory, "orders-fulfillment-test.db"),
    ADMIN_ORDER_EMAIL: "orders@example.com",
    SHOP_DATA_ENCRYPTION_KEY: "00".repeat(32),
  },
);

const dashboardDbDirectory = mkdtempSync(path.join(tmpdir(), "fragforge-dashboard-db-"));
run(
  node,
  ["--conditions=react-server", "--test", "tests/shop/admin-dashboard-integration.test.mjs"],
  {
    SHOP_COMPILED_DIR: compileDir,
    FRAGFORGE_DB_PATH: path.join(dashboardDbDirectory, "admin-dashboard-test.db"),
    SHOP_DATA_ENCRYPTION_KEY: "00".repeat(32),
  },
);

const contentCommunityDbDirectory = mkdtempSync(path.join(tmpdir(), "fragforge-content-community-db-"));
run(
  node,
  ["--conditions=react-server", "--test", "tests/shop/content-community-integration.test.mjs"],
  {
    SHOP_COMPILED_DIR: compileDir,
    FRAGFORGE_DB_PATH: path.join(contentCommunityDbDirectory, "content-community-test.db"),
    SHOP_DATA_ENCRYPTION_KEY: "00".repeat(32),
  },
);

const round2DbDirectory = mkdtempSync(path.join(tmpdir(), "fragforge-round2-db-"));
run(
  node,
  ["--conditions=react-server", "--test", "tests/shop/fix-round-2-integration.test.mjs"],
  {
    SHOP_COMPILED_DIR: compileDir,
    FRAGFORGE_DB_PATH: path.join(round2DbDirectory, "round2-test.db"),
    ADMIN_ORDER_EMAIL: "orders@example.com",
    SHOP_DATA_ENCRYPTION_KEY: "00".repeat(32),
  },
);

const round3DbDirectory = mkdtempSync(path.join(tmpdir(), "fragforge-round3-db-"));
run(
  node,
  ["--conditions=react-server", "--test", "tests/shop/fix-round-3-integration.test.mjs"],
  {
    SHOP_COMPILED_DIR: compileDir,
    FRAGFORGE_DB_PATH: path.join(round3DbDirectory, "round3-test.db"),
    ADMIN_ORDER_EMAIL: "orders@example.com",
    SHOP_DATA_ENCRYPTION_KEY: "00".repeat(32),
  },
);

const round4DbDirectory = mkdtempSync(path.join(tmpdir(), "fragforge-round4-db-"));
run(
  node,
  ["--conditions=react-server", "--test", "tests/shop/fix-round-4-integration.test.mjs"],
  {
    SHOP_COMPILED_DIR: compileDir,
    FRAGFORGE_DB_PATH: path.join(round4DbDirectory, "round4-test.db"),
    SHOP_DATA_ENCRYPTION_KEY: "00".repeat(32),
  },
);


const round5DbDirectory = mkdtempSync(path.join(tmpdir(), "fragforge-round5-db-"));
run(
  node,
  ["--conditions=react-server", "--test", "tests/shop/fix-round-5-integration.test.mjs"],
  {
    SHOP_COMPILED_DIR: compileDir,
    FRAGFORGE_DB_PATH: path.join(round5DbDirectory, "round5-test.db"),
    ADMIN_ORDER_EMAIL: "orders@example.com",
    SHOP_DATA_ENCRYPTION_KEY: "00".repeat(32),
  },
);

const round6DbDirectory = mkdtempSync(path.join(tmpdir(), "fragforge-round6-db-"));
run(
  node,
  ["--conditions=react-server", "--test", "tests/shop/fix-round-6-integration.test.mjs"],
  {
    SHOP_COMPILED_DIR: compileDir,
    FRAGFORGE_DB_PATH: path.join(round6DbDirectory, "round6-test.db"),
    ADMIN_ORDER_EMAIL: "orders@example.com",
    SHOP_DATA_ENCRYPTION_KEY: "00".repeat(32),
  },
);

const round7DbDirectory = mkdtempSync(path.join(tmpdir(), "fragforge-round7-db-"));
run(
  node,
  ["--conditions=react-server", "--test", "tests/shop/fix-round-7-integration.test.mjs"],
  {
    SHOP_COMPILED_DIR: compileDir,
    FRAGFORGE_DB_PATH: path.join(round7DbDirectory, "round7-test.db"),
    ADMIN_ORDER_EMAIL: "orders@example.com",
    SHOP_DATA_ENCRYPTION_KEY: "00".repeat(32),
  },
);

const round8DbDirectory = mkdtempSync(path.join(tmpdir(), "fragforge-round8-db-"));
run(
  node,
  ["--conditions=react-server", "--test", "tests/shop/fix-round-8-integration.test.mjs"],
  {
    SHOP_COMPILED_DIR: compileDir,
    FRAGFORGE_DB_PATH: path.join(round8DbDirectory, "round8-test.db"),
    ADMIN_ORDER_EMAIL: "orders@example.com",
    SHOP_DATA_ENCRYPTION_KEY: "00".repeat(32),
  },
);

const round9DbDirectory = mkdtempSync(path.join(tmpdir(), "fragforge-round9-db-"));
run(
  node,
  ["--conditions=react-server", "--test", "tests/shop/fix-round-9-integration.test.mjs"],
  {
    SHOP_COMPILED_DIR: compileDir,
    FRAGFORGE_DB_PATH: path.join(round9DbDirectory, "round9-test.db"),
    ADMIN_ORDER_EMAIL: "orders@example.com",
    SHOP_DATA_ENCRYPTION_KEY: "00".repeat(32),
  },
);

const round10DbDirectory = mkdtempSync(path.join(tmpdir(), "fragforge-round10-db-"));
run(
  node,
  ["--conditions=react-server", "--test", "tests/shop/fix-round-10-integration.test.mjs"],
  {
    SHOP_COMPILED_DIR: compileDir,
    FRAGFORGE_DB_PATH: path.join(round10DbDirectory, "round10-test.db"),
    ADMIN_ORDER_EMAIL: "orders@example.com",
    SHOP_DATA_ENCRYPTION_KEY: "00".repeat(32),
  },
);

const round11DbDirectory = mkdtempSync(path.join(tmpdir(), "fragforge-round11-db-"));
run(
  node,
  ["--conditions=react-server", "--test", "tests/shop/fix-round-11-integration.test.mjs"],
  {
    SHOP_COMPILED_DIR: compileDir,
    FRAGFORGE_DB_PATH: path.join(round11DbDirectory, "round11-test.db"),
    ADMIN_ORDER_EMAIL: "orders@example.com",
    SHOP_DATA_ENCRYPTION_KEY: "00".repeat(32),
  },
);
