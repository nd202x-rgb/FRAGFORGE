const { app, BrowserWindow, shell, ipcMain } = require("electron");
const { spawn, execFile } = require("child_process");
const path = require("path");
const fs = require("fs");
const http = require("http");
const https = require("https");
const os = require("os");
const crypto = require("crypto");

const PORT = 3478;
const INTERNAL_PORT = 3480;
// Loopback is the safe default because Cloudflare and the local browser use the
// trusted edge on the same machine. LAN exposure is a deliberate owner opt-in;
// plain HTTP on an untrusted network exposes the authenticated application surface.
const BIND = process.env.FF_ELECTRON_BIND_LAN === "true" ? "0.0.0.0" : "127.0.0.1";
const LOCAL = `http://127.0.0.1:${PORT}`;

let serverProc = null;
let edgeServer = null;
const ONLINE_SERVER = "https://fragforge-production.up.railway.app";

let mode = "local"; // "local" | "join"

// --- cloudflared quick tunnel: public URL for cross-internet hosting ---
const TUNNEL_DIR = () => path.join(app.getPath("userData"), "bin");
const TUNNEL_BIN = () =>
  path.join(TUNNEL_DIR(), process.platform === "win32" ? "cloudflared.exe" : "cloudflared");
const TUNNEL_DOWNLOAD = {
  win32: "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe",
  linux: "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64",
};
let tunnelProc = null;
let tunnelUrl = null;
let tunnelState = "idle"; // idle | downloading | starting | ready | error
let tunnelErr = null;

function downloadFile(url, dest, depth = 0) {
  return new Promise((resolve, reject) => {
    https
      .get(url, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && depth < 5) {
          res.resume();
          resolve(downloadFile(res.headers.location, dest, depth + 1));
          return;
        }
        if (res.statusCode !== 200) {
          res.resume();
          reject(new Error(`download failed: ${res.statusCode}`));
          return;
        }
        const out = fs.createWriteStream(dest);
        res.pipe(out);
        out.on("finish", () => out.close(resolve));
        out.on("error", reject);
      })
      .on("error", reject);
  });
}

async function ensureTunnelBin() {
  const bin = TUNNEL_BIN();
  if (fs.existsSync(bin)) return bin;
  fs.mkdirSync(TUNNEL_DIR(), { recursive: true });
  if (process.platform === "darwin") {
    const tgz = path.join(TUNNEL_DIR(), "cloudflared.tgz");
    await downloadFile(
      "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-darwin-amd64.tgz",
      tgz,
    );
    await new Promise((res, rej) =>
      execFile("tar", ["-xzf", tgz, "-C", TUNNEL_DIR()], (e) => (e ? rej(e) : res())),
    );
    fs.unlinkSync(tgz);
  } else {
    const url = TUNNEL_DOWNLOAD[process.platform];
    if (!url) throw new Error(`no tunnel binary for ${process.platform}`);
    await downloadFile(url, bin);
    if (process.platform !== "win32") fs.chmodSync(bin, 0o755);
  }
  return bin;
}

function isStablePublicHttpsOrigin(value) {
  if (!value) return false;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) return false;
    if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".trycloudflare.com")) return false;
    if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
      const parts = host.split(".").map(Number);
      const [a, b] = parts;
      if (a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254)) return false;
    }
    if (host === "::1" || host.startsWith("fe80:") || host.startsWith("fc") || host.startsWith("fd")) return false;
    return true;
  } catch {
    return false;
  }
}

function startTunnel() {
  if (tunnelProc || tunnelState === "downloading") return;
  tunnelState = "downloading";
  tunnelErr = null;
  ensureTunnelBin()
    .then((bin) => {
      tunnelState = "starting";
      const ownerEnv = { ...process.env, ...loadOwnerRuntimeConfig() };
      const namedTunnelToken = ownerEnv.CLOUDFLARE_TUNNEL_TOKEN;
      // Quick tunnels are intentionally only a reachability/demo mechanism: their
      // random hostname cannot be a canonical payment/webhook origin. A named
      // tunnel token plus matching APP_BASE_URL is required for stable public use.
      if (namedTunnelToken && !isStablePublicHttpsOrigin(ownerEnv.APP_BASE_URL)) {
        tunnelState = "error";
        tunnelErr = "A named tunnel requires APP_BASE_URL to be the exact stable public HTTPS origin configured for that tunnel";
        return;
      }
      const args = namedTunnelToken
        ? ["tunnel", "run", "--token", namedTunnelToken, "--no-autoupdate"]
        : ["tunnel", "--url", LOCAL, "--no-autoupdate"];
      tunnelProc = spawn(bin, args, {
        env: { ...ownerEnv, NO_AUTOUPDATE: "true", TUNNEL_METRICS: "127.0.0.1:0" },
      });
      const onData = (d) => {
        const text = String(d);
        const m = text.match(/https:\/\/[-a-z0-9]+\.trycloudflare\.com/);
        if (!namedTunnelToken && m && !tunnelUrl) {
          tunnelUrl = m[0];
          tunnelState = "ready";
          return;
        }
        if (
          namedTunnelToken &&
          !tunnelUrl &&
          /(?:registered tunnel connection|connection .* registered|connected to cloudflare)/i.test(text)
        ) {
          // The public hostname is owned by Cloudflare Tunnel configuration, not
          // printed as a random quick-tunnel URL. It must match APP_BASE_URL.
          tunnelUrl = ownerEnv.APP_BASE_URL || null;
          tunnelState = ownerEnv.APP_BASE_URL ? "ready" : "error";
          tunnelErr = ownerEnv.APP_BASE_URL
            ? tunnelErr
            : "APP_BASE_URL must exactly match the named tunnel public hostname";
        }
      };
      tunnelProc.stdout.on("data", onData);
      tunnelProc.stderr.on("data", onData);
      tunnelProc.on("exit", () => {
        tunnelProc = null;
        if (tunnelState !== "ready") tunnelState = "error";
        tunnelErr = tunnelErr ?? "tunnel exited";
      });
      tunnelProc.on("error", (e) => {
        tunnelProc = null;
        tunnelState = "error";
        tunnelErr = String(e);
      });
    })
    .catch((e) => {
      tunnelState = "error";
      tunnelErr = String(e);
    });
}

function stopTunnel() {
  if (tunnelProc) tunnelProc.kill();
  tunnelProc = null;
  tunnelUrl = null;
  tunnelState = "idle";
}
// ----------------------------------------------------------------------

function statePath() {
  return path.join(app.getPath("userData"), "launcher-state.json");
}
function loadState() {
  try {
    return JSON.parse(fs.readFileSync(statePath(), "utf8"));
  } catch {
    return {};
  }
}
function saveState(patch) {
  try {
    fs.writeFileSync(statePath(), JSON.stringify({ ...loadState(), ...patch }));
  } catch {}
}

function lanUrls() {
  const urls = [LOCAL];
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    for (const a of addrs ?? []) {
      if (a.family === "IPv4" && !a.internal) {
        urls.push(`http://${a.address}:${PORT}`);
      }
    }
  }
  return urls;
}

function waitForServer(url, timeoutMs = 30000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => {
      const req = http.get(url, (res) => {
        res.resume();
        resolve(true);
      });
      req.on("error", () => {
        req.destroy();
        if (Date.now() - start > timeoutMs) resolve(false);
        else setTimeout(tick, 300);
      });
    };
    tick();
  });
}

function probe(url, timeoutMs = 4000) {
  return new Promise((resolve) => {
    const mod = url.startsWith("https") ? https : http;
    const req = mod.get(url, { timeout: timeoutMs }, (res) => {
      res.resume();
      resolve(res.statusCode < 500);
    });
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
    req.on("error", () => resolve(false));
  });
}


function runtimeSecretsPath() {
  return path.join(app.getPath("userData"), "runtime-secrets.json");
}

function ownerConfigPath() {
  return path.join(app.getPath("userData"), "fragforge-config.json");
}

function readJsonFile(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/** Creates laptop-local keys on first run with owner-only file permissions. */
function loadRuntimeSecrets() {
  const file = runtimeSecretsPath();
  const existing = readJsonFile(file);
  const generated = { ...existing };
  let changed = false;
  for (const key of ["SHOP_SESSION_SECRET", "SHOP_DATA_ENCRYPTION_KEY", "SHOP_TRUSTED_PROXY_TOKEN"]) {
    if (typeof generated[key] !== "string" || generated[key].length < 32) {
      generated[key] = crypto.randomBytes(32).toString("hex");
      changed = true;
    }
  }
  if (changed || !fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, JSON.stringify(generated, null, 2), { mode: 0o600 });
    try { fs.chmodSync(file, 0o600); } catch {}
  }
  return generated;
}

function loadOwnerRuntimeConfig() {
  const cfg = readJsonFile(ownerConfigPath());
  // Accept both the documented {"env": {"NAME":"value"}} shape and plain
  // top-level NAME/value entries for backward compatibility with handwritten files.
  const source = cfg.env && typeof cfg.env === "object" && !Array.isArray(cfg.env) ? cfg.env : cfg;
  const out = {};
  for (const [key, value] of Object.entries(source)) {
    if (/^[A-Z][A-Z0-9_]*$/.test(key) && typeof value === "string") out[key] = value;
  }
  return out;
}

/**
 * Small trusted local edge. The Next server is bound only to loopback while
 * this proxy owns the LAN/tunnel port, strips spoofable forwarding/trust
 * headers, and injects the server-only proof plus actual socket IP. This is
 * the concrete edge identity required by the application's mutation guard.
 */
function startTrustedEdge(token, canonicalBaseUrl) {
  if (edgeServer) return;
  let canonical = null;
  try {
    canonical = canonicalBaseUrl ? new URL(canonicalBaseUrl) : null;
  } catch {
    canonical = null;
  }
  edgeServer = http.createServer((req, res) => {
    const headers = { ...req.headers };
    delete headers["x-ff-proxy-trust"];
    for (const name of Object.keys(headers)) {
      if (name.startsWith("x-forwarded-")) delete headers[name];
    }
    delete headers["x-real-ip"];
    const remote = String(req.socket.remoteAddress || "127.0.0.1").replace(/^::ffff:/, "");
    const host = String(req.headers.host || "").toLowerCase();
    headers["x-ff-proxy-trust"] = token;
    headers["x-forwarded-for"] = remote;
    headers["x-real-ip"] = remote;
    // The local upstream is plain HTTP, but a Cloudflare quick tunnel terminates
    // public HTTPS before calling this edge. Infer only from the actual public
    // tunnel hostname rather than trusting any client-supplied forwarding header.
    headers["x-forwarded-proto"] =
      canonical && host === canonical.host.toLowerCase()
        ? canonical.protocol.replace(":", "")
        : host.endsWith(".trycloudflare.com")
          ? "https"
          : "http";
    const upstream = http.request(
      {
        hostname: "127.0.0.1",
        port: INTERNAL_PORT,
        path: req.url,
        method: req.method,
        headers,
        timeout: 30000,
      },
      (upstreamRes) => {
        res.writeHead(upstreamRes.statusCode || 502, upstreamRes.headers);
        upstreamRes.pipe(res);
      },
    );
    upstream.on("timeout", () => upstream.destroy(new Error("upstream timeout")));
    upstream.on("error", () => {
      if (!res.headersSent) res.writeHead(502, { "content-type": "text/plain" });
      res.end("FragForge local server is unavailable");
    });
    req.pipe(upstream);
  });
  edgeServer.listen(PORT, BIND);
}

function seedDataDir(appDir, userDataDir) {
  const bundled = path.join(appDir, "data");
  const target = path.join(userDataDir, "data");
  if (fs.existsSync(bundled) && !fs.existsSync(target)) {
    fs.cpSync(bundled, target, { recursive: true });
  }
  fs.mkdirSync(target, { recursive: true });
  return userDataDir;
}

async function startLocalServer() {
  if (serverProc) return;
  const appDir = path.join(process.resourcesPath, "app");
  const serverJs = path.join(appDir, "server.js");
  if (!fs.existsSync(serverJs)) return; // dev mode: connect to an externally started server
  const dataRoot = seedDataDir(appDir, app.getPath("userData"));

  const runtimeSecrets = loadRuntimeSecrets();
  const packagedConfig = readJsonFile(path.join(process.resourcesPath, "config.json"));
  const ownerConfig = loadOwnerRuntimeConfig();
  const env = {
    ...process.env,
    ...packagedConfig,
    ...runtimeSecrets,
    ...ownerConfig,
    ELECTRON_RUN_AS_NODE: "1",
    NODE_ENV: "production",
    // The customer-facing trusted edge owns PORT; Next itself is loopback-only.
    PORT: String(INTERNAL_PORT),
    HOSTNAME: "127.0.0.1",
    FRAGFORGE_DATA_DIR: dataRoot,
    FRAGFORGE_DB_PATH: path.join(dataRoot, "data", "fragforge.db"),
    SHOP_TRUSTED_PROXY_TOKEN: runtimeSecrets.SHOP_TRUSTED_PROXY_TOKEN,
  };
  if (!env.APP_BASE_URL) env.APP_BASE_URL = LOCAL;

  serverProc = spawn(process.execPath, [serverJs], { cwd: appDir, env });
  startTrustedEdge(runtimeSecrets.SHOP_TRUSTED_PROXY_TOKEN, env.APP_BASE_URL);
  serverProc.on("error", () => {});
  serverProc.on("exit", () => {
    serverProc = null;
  });
}

function openGame(win, base) {
  win.setMinimumSize(1024, 640);
  win.setSize(1440, 900);
  win.center();
  win.loadURL(base);
}

function makeWindow() {
  const win = new BrowserWindow({
    width: 560,
    height: 560,
    resizable: true,
    backgroundColor: "#0a0a0f",
    title: "FragForge",
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      preload: path.join(__dirname, "preload.js"),
    },
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    const allowed = mode === "join" ? loadState().serverUrl : LOCAL;
    if (url.startsWith("http") && allowed && !url.startsWith(allowed)) {
      shell.openExternal(url);
      return { action: "deny" };
    }
    return { action: "allow" };
  });
  win.webContents.on("will-navigate", (event, url) => {
    const allowed = mode === "join" ? loadState().serverUrl : LOCAL;
    if (
      url.startsWith("http") &&
      allowed &&
      !url.startsWith(allowed) &&
      !url.startsWith(LOCAL)
    ) {
      event.preventDefault();
      shell.openExternal(url);
    }
  });
  return win;
}

app.whenReady().then(async () => {
  const win = makeWindow();

  ipcMain.handle("ff:host-info", () => ({ urls: lanUrls() }));

  ipcMain.handle("ff:tunnel-status", () => ({
    state: tunnelState,
    url: tunnelUrl,
    err: tunnelErr,
  }));

  ipcMain.handle("ff:play", async (_e, host) => {
    mode = "local";
    saveState({ mode: "local" });
    await startLocalServer();
    await waitForServer(LOCAL);
    openGame(win, LOCAL);
    return { ok: true };
  });

  // host: start server + internet tunnel but stay on the share screen
  ipcMain.handle("ff:host", async () => {
    mode = "local";
    saveState({ mode: "local" });
    await startLocalServer();
    const up = await waitForServer(LOCAL);
    startTunnel();
    return { ok: up };
  });

  ipcMain.handle("ff:open", () => {
    openGame(win, LOCAL);
    return { ok: true };
  });

  ipcMain.handle("ff:join-online", async () => {
    const ok = await probe(ONLINE_SERVER);
    if (!ok) return { ok: false };
    mode = "join";
    saveState({ mode: "join", serverUrl: ONLINE_SERVER });
    openGame(win, ONLINE_SERVER);
    return { ok: true };
  });

  ipcMain.handle("ff:join", async (_e, url) => {
    const base = url.replace(/\/+$/, "");
    const ok = await probe(base);
    if (!ok) return { ok: false };
    mode = "join";
    saveState({ mode: "join", serverUrl: base });
    openGame(win, base);
    return { ok: true };
  });

  // return to the launcher (from a join session)
  ipcMain.handle("ff:launcher", () => {
    mode = "local";
    saveState({ mode: "local" });
    stopTunnel();
    win.setSize(560, 560);
    win.center();
    win.loadFile(path.join(__dirname, "launcher.html"));
  });

  // Always-online startup: join the shared server straight away (Discord-style);
  // the launcher is only the fallback when it's unreachable.
  win.loadFile(path.join(__dirname, "launcher.html"));
  (async () => {
    if (await probe(ONLINE_SERVER, 6000)) {
      mode = "join";
      saveState({ mode: "join", serverUrl: ONLINE_SERVER });
      openGame(win, ONLINE_SERVER);
    }
  })();
});

app.on("window-all-closed", () => {
  if (serverProc) serverProc.kill();
  if (tunnelProc) tunnelProc.kill();
  if (edgeServer) edgeServer.close();
  app.quit();
});

app.on("quit", () => {
  if (serverProc) serverProc.kill();
  if (tunnelProc) tunnelProc.kill();
  if (edgeServer) edgeServer.close();
});
