import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";

const next = fileURLToPath(new URL("./node_modules/next/dist/bin/next", import.meta.url));
const child = spawn(process.execPath, [next, "dev", "-H", "127.0.0.1", "-p", "3201"], {
  stdio: "inherit",
  env: { ...process.env, AI_CONVERSATION_SECRET: randomBytes(32).toString("hex") },
});
child.on("exit", (code) => process.exit(code ?? 0));
