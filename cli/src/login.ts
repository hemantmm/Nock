import readline from "node:readline/promises";
import { saveCredentials, type StoredCredentials } from "./config.js";

export async function loginWithPassword(input: {
  server: string;
  email: string;
  password: string;
  name?: string;
}): Promise<StoredCredentials> {
  const response = await fetch(`${input.server.replace(/\/+$/, "")}/api/auth/cli`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ email: input.email, password: input.password, name: input.name || "CLI" }),
  });
  const body = (await response.json()) as { token?: string; email?: string; error?: string };
  if (!response.ok || !body.token) throw new Error(body.error || "Login failed.");
  return { server: input.server.replace(/\/+$/, ""), token: body.token, email: body.email };
}

export function persistLogin(credentials: StoredCredentials, dir?: string): void {
  saveCredentials(credentials, dir);
}

export async function promptText(prompt: string): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await rl.question(prompt);
    return answer.trim();
  } finally {
    rl.close();
  }
}

export async function promptPassword(prompt: string): Promise<string> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    return promptText(prompt);
  }
  return new Promise((resolve, reject) => {
    process.stdout.write(prompt);
    const stdin = process.stdin;
    const wasRaw = stdin.isRaw;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");

    let value = "";
    const cleanup = () => {
      stdin.removeListener("data", onData);
      stdin.setRawMode(Boolean(wasRaw));
      stdin.pause();
    };
    const onData = (chunk: string) => {
      for (const char of chunk) {
        if (char === "\r" || char === "\n") {
          cleanup();
          process.stdout.write("\n");
          resolve(value);
          return;
        }
        if (char === "\u0003") {
          cleanup();
          process.stdout.write("\n");
          reject(new Error("Login cancelled."));
          return;
        }
        if (char === "\u007f" || char === "\b") {
          value = value.slice(0, -1);
          continue;
        }
        value += char;
      }
    };
    stdin.on("data", onData);
  });
}
