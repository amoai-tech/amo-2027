import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../scripts/start-standalone.mjs", import.meta.url));

async function waitFor(check: () => boolean, timeoutMs = 5000) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error("timed out waiting for condition");
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

test("start-standalone forwards SIGTERM to the Next server and exits after graceful shutdown", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "amo-standalone-"));
  const standalone = path.join(dir, ".next", "standalone");
  mkdirSync(standalone, { recursive: true });
  const ready = path.join(dir, "ready");
  const terminated = path.join(dir, "terminated");
  writeFileSync(
    path.join(standalone, "server.js"),
    `const fs = require("node:fs");
fs.writeFileSync(${JSON.stringify(ready)}, String(process.pid));
process.on("SIGTERM", () => { fs.writeFileSync(${JSON.stringify(terminated)}, "SIGTERM"); process.exit(0); });
setInterval(() => {}, 1000);`,
  );
  const wrapper = spawn(process.execPath, [script], {
    cwd: dir,
    stdio: "ignore",
    env: { ...process.env, PORT: "0" },
  });
  try {
    await waitFor(() => existsSync(ready));
    wrapper.kill("SIGTERM");
    await waitFor(() => wrapper.exitCode !== null || wrapper.signalCode !== null);
    assert.equal(wrapper.exitCode, 0);
    assert.equal(readFileSync(terminated, "utf8"), "SIGTERM");
  } finally {
    if (wrapper.exitCode === null && wrapper.signalCode === null) wrapper.kill("SIGKILL");
    rmSync(dir, { recursive: true, force: true });
  }
});
