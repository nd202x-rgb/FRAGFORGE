import { cpSync, existsSync } from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

const root = process.cwd();
const standalone = path.join(root, ".next", "standalone");
const server = path.join(standalone, "server.js");
if (!existsSync(server)) {
  console.error("Missing .next/standalone/server.js. Run npm run build first.");
  process.exit(1);
}

// next start is unsupported with output:'standalone'. Standalone intentionally
// excludes static/public assets, so synchronize them before launching.
cpSync(path.join(root, ".next", "static"), path.join(standalone, ".next", "static"), { recursive: true });
if (existsSync(path.join(root, "public"))) {
  cpSync(path.join(root, "public"), path.join(standalone, "public"), { recursive: true });
}

// Normalize persistence before changing cwd. A legacy relative DB setting must
// refer to the durable project checkout, never to disposable .next/standalone
// output. New deployments should prefer an absolute FRAGFORGE_DB_PATH or
// FRAGFORGE_DATA_DIR outside any build directory.
const childEnv = { ...process.env };
if (childEnv.FRAGFORGE_DB_PATH && !path.isAbsolute(childEnv.FRAGFORGE_DB_PATH)) {
  childEnv.FRAGFORGE_DB_PATH = path.resolve(root, childEnv.FRAGFORGE_DB_PATH);
}
if (!childEnv.FRAGFORGE_DATA_DIR && !childEnv.FRAGFORGE_DB_PATH) {
  childEnv.FRAGFORGE_DATA_DIR = root;
}
const child = spawn(process.execPath, [server], {
  cwd: standalone,
  env: childEnv,
  stdio: "inherit",
});
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => child.kill(signal));
}
child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exit(code ?? 1);
});
