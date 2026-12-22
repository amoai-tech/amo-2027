// Proposed replacement for the `start` script when next.config.ts sets output: "standalone".
// Next does not copy public/ or .next/static into .next/standalone by default.
// Docs: https://nextjs.org/docs/app/api-reference/config/next-config-js/output
import { cpSync, existsSync } from "node:fs";
import { spawn } from "node:child_process";
import path from "node:path";

const root = process.cwd();
const standaloneDir = path.join(root, ".next", "standalone");
const server = path.join(standaloneDir, "server.js");

if (!existsSync(server)) {
  console.error("Missing .next/standalone/server.js. Run `npm run build` first.");
  process.exit(1);
}

const publicDir = path.join(root, "public");
if (existsSync(publicDir)) {
  cpSync(publicDir, path.join(standaloneDir, "public"), { recursive: true });
}
const staticDir = path.join(root, ".next", "static");
if (existsSync(staticDir)) {
  cpSync(staticDir, path.join(standaloneDir, ".next", "static"), { recursive: true });
}

const child = spawn(process.execPath, [server], {
  cwd: standaloneDir,
  stdio: "inherit",
  env: {
    ...process.env,
    NODE_ENV: process.env.NODE_ENV ?? "production",
    PORT: process.env.PORT ?? "3000",
    HOSTNAME: process.env.HOSTNAME ?? "127.0.0.1",
  },
});

child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exit(code ?? 1);
});
