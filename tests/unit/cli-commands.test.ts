import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseArgs } from "../../cli/src/args";
import { loadCredentials, removeCredentials, saveCredentials } from "../../cli/src/config";
import { formatEndpointsList, formatTailedEvent } from "../../cli/src/output";

describe("CLI commands, logout, and formatting", () => {
  it("parses tail, logout, and endpoints subcommands", () => {
    expect(parseArgs(["tail", "ep_abcdefghijklmnopqrst", "--from", "evt_1", "--json"])).toEqual({
      command: "tail",
      endpointId: "ep_abcdefghijklmnopqrst",
      server: undefined,
      token: undefined,
      json: true,
      from: "evt_1",
    });

    expect(parseArgs(["logout", "--server", "https://hooks.example.com"])).toEqual({
      command: "logout",
      server: "https://hooks.example.com",
      token: undefined,
      json: false,
    });

    expect(parseArgs(["endpoints", "list", "--workspace", "ws_123", "--json"])).toEqual({
      command: "endpoints",
      subcommand: "list",
      workspaceId: "ws_123",
      server: undefined,
      token: undefined,
      json: true,
    });

    expect(parseArgs(["endpoints", "create", "Stripe prod", "--workspace", "ws_123"])).toEqual({
      command: "endpoints",
      subcommand: "create",
      name: "Stripe prod",
      workspaceId: "ws_123",
      server: undefined,
      token: undefined,
      json: false,
    });
  });

  it("removes saved credentials on logout only when server matches", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hooktrace-logout-"));
    saveCredentials({ server: "http://127.0.0.1:4317", token: "ht_secret", email: "dev@example.com" }, dir);
    expect(removeCredentials("http://other.example.com", dir)).toBe(false);
    expect(loadCredentials("http://127.0.0.1:4317", dir)?.token).toBe("ht_secret");

    expect(removeCredentials("http://127.0.0.1:4317", dir)).toBe(true);
    expect(loadCredentials("http://127.0.0.1:4317", dir)).toBeNull();
    expect(removeCredentials(undefined, dir)).toBe(false);
  });

  it("formats tailed events and endpoints list in JSON and human modes", () => {
    const tailedJson = formatTailedEvent(
      {
        id: "evt_1",
        time: "2026-12-01T10:00:00.000Z",
        method: "POST",
        path: "/h/ep_123/stripe",
        bodySize: 42,
        provider: "stripe",
        verification: "valid",
        reason: "ok",
        summary: "ok",
      },
      true,
    );
    expect(JSON.parse(tailedJson)).toMatchObject({ id: "evt_1", verification: "valid", bodySize: 42 });

    const listText = formatEndpointsList(
      [
        {
          id: "ep_1",
          name: "Stripe",
          hookPath: "/h/ep_1",
          workspaceId: null,
          workspaceName: null,
          role: "owner",
          signingProvider: "stripe",
          createdAt: "2026-12-01T10:00:00.000Z",
          stats: { eventCount: 5, lastEventAt: null, unacknowledgedAlertCount: 2, activeRetryCount: 0 },
        },
      ],
      false,
    );
    expect(listText).toContain("ep_1");
    expect(listText).toContain("Stripe");
    expect(listText).toContain("5 events");
  });
});
