#!/usr/bin/env node
import { pathToFileURL } from "node:url";
import { createEndpoint, listEndpoints } from "./api.js";
import { HELP, parseArgs } from "./args.js";
import { configDir, loadCredentials, removeCredentials } from "./config.js";
import { loginWithPassword, persistLogin, promptPassword, promptText } from "./login.js";
import { formatEndpointsList } from "./output.js";
import { listen, replayEvent, tail } from "./session.js";
import { resolveForwardBase } from "./target.js";

const DEFAULT_SERVER = "http://localhost:4317";

export async function main(argv: string[]): Promise<number> {
  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs(argv);
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Could not read the command.");
    console.error(HELP);
    return 1;
  }
  if (parsed.command === "help") {
    console.log(HELP);
    return 0;
  }
  const server = (parsed.server || process.env.HOOKTRACE_URL || DEFAULT_SERVER).replace(/\/+$/, "");

  if (parsed.command === "login") {
    try {
      const dir = configDir();
      if (parsed.token) {
        persistLogin({ server, token: parsed.token, email: parsed.email }, dir);
      } else {
        let email = parsed.email || process.env.HOOKTRACE_EMAIL || "";
        let password = parsed.password || process.env.HOOKTRACE_PASSWORD || "";
        if (!email && process.stdin.isTTY) {
          email = await promptText("Email: ");
        }
        if (!password && process.stdin.isTTY) {
          password = await promptPassword("Password: ");
        }
        if (!email || !password) {
          console.error("Pass --email and --password, or --token from account settings.");
          return 1;
        }
        const credentials = await loginWithPassword({ server, email, password, name: parsed.name });
        persistLogin(credentials, dir);
      }
      console.log(`Saved API credentials for ${server}`);
      return 0;
    } catch (error) {
      console.error(error instanceof Error ? error.message : "Login failed.");
      return 1;
    }
  }

  if (parsed.command === "logout") {
    const removed = removeCredentials(parsed.server ? server : undefined, configDir());
    if (parsed.json) {
      console.log(JSON.stringify({ loggedOut: removed }));
    } else if (removed) {
      console.log("Removed saved HookTrace credentials.");
    } else {
      console.log("No matching saved credentials found.");
    }
    return 0;
  }

  const token = parsed.token || process.env.HOOKTRACE_TOKEN || loadCredentials(server)?.token || "";
  if (!token) {
    console.error("Missing token. Run hooktrace login, pass --token, set HOOKTRACE_TOKEN, or use an inbox URL ending in #t=<token>.");
    return 1;
  }

  if (parsed.command === "endpoints") {
    try {
      if (parsed.subcommand === "list") {
        const endpoints = await listEndpoints(server, token, parsed.workspaceId);
        console.log(formatEndpointsList(endpoints, parsed.json));
        return 0;
      }
      const created = await createEndpoint(server, token, {
        name: parsed.name,
        workspaceId: parsed.workspaceId,
      });
      if (parsed.json) {
        console.log(JSON.stringify(created));
      } else {
        console.log(`Created ${created.id} (${created.name})`);
        console.log(`Ingest URL:  ${server}${created.hookPath}`);
        console.log(`Inbox URL:   ${server}/inbox/${created.id}#t=${created.token}`);
        console.log(`Owner token: ${created.token}`);
      }
      return 0;
    } catch (error) {
      console.error(error instanceof Error ? error.message : "Endpoint command failed.");
      return 1;
    }
  }

  if (parsed.command === "tail") {
    const controller = new AbortController();
    const stop = () => controller.abort();
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
    await tail(
      {
        server,
        token,
        endpointId: parsed.endpointId,
        json: parsed.json,
        from: parsed.from,
      },
      controller.signal,
    );
    return 0;
  }

  let forwardBase: string;
  try {
    forwardBase = resolveForwardBase({ forward: parsed.forward, port: parsed.port, path: parsed.path });
  } catch (error) {
    console.error(error instanceof Error ? error.message : "The forward target is invalid.");
    return 1;
  }
  const options = {
    server,
    token,
    endpointId: parsed.command === "listen" ? parsed.endpointId : "",
    forwardBase,
    json: parsed.json,
    from: parsed.command === "listen" ? parsed.from : null,
  };
  if (parsed.command === "replay") {
    try {
      await replayEvent(parsed.eventId, options);
      return 0;
    } catch (error) {
      console.error(error instanceof Error ? error.message : "Replay failed.");
      return 1;
    }
  }
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  await listen(options, controller.signal);
  return 0;
}

const invoked = process.argv[1] ? pathToFileURL(process.argv[1]).href : "";
if (import.meta.url === invoked) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (error: unknown) => {
      console.error(error instanceof Error ? error.message : "hooktrace failed");
      process.exit(1);
    },
  );
}
