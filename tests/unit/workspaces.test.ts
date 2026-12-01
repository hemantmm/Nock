import { describe, expect, it } from "vitest";
import { HttpError } from "../../src/lib/http";
import {
  acknowledgeEndpointAlertsSchema,
  acknowledgeGlobalAlertsSchema,
  createInviteSchema,
  createWorkspaceSchema,
  parseSchema,
  testAlertSchema,
  transferEndpointSchema,
  updateMemberRoleSchema,
} from "../../src/lib/validation";
import { hasWorkspacePermission, isWorkspaceId, normalizeWorkspaceRole } from "../../src/lib/workspaces";

describe("workspaces, transfer, and alerts validation & RBAC helpers", () => {
  it("enforces role hierarchy", () => {
    expect(hasWorkspacePermission("owner", "owner")).toBe(true);
    expect(hasWorkspacePermission("owner", "viewer")).toBe(true);
    expect(hasWorkspacePermission("admin", "admin")).toBe(true);
    expect(hasWorkspacePermission("admin", "owner")).toBe(false);
    expect(hasWorkspacePermission("member", "member")).toBe(true);
    expect(hasWorkspacePermission("member", "admin")).toBe(false);
    expect(hasWorkspacePermission("viewer", "viewer")).toBe(true);
    expect(hasWorkspacePermission("viewer", "member")).toBe(false);
    expect(normalizeWorkspaceRole("unexpected")).toBe("viewer");
  });

  it("validates workspace IDs and request schemas", () => {
    expect(isWorkspaceId("ws_abcdefghijklmnop")).toBe(true);
    expect(isWorkspaceId("ep_abcdefghijklmnop")).toBe(false);

    expect(parseSchema(createWorkspaceSchema, { name: "  Billing Team  " })).toEqual({ name: "Billing Team" });
    expect(() => parseSchema(createWorkspaceSchema, { name: "   " })).toThrowError(HttpError);

    expect(parseSchema(createInviteSchema, { email: "dev@example.com" })).toEqual({
      email: "dev@example.com",
      role: "member",
      expiresInDays: 7,
    });
    expect(() => parseSchema(createInviteSchema, { role: "owner" })).toThrowError(HttpError);

    expect(parseSchema(updateMemberRoleSchema, { role: "admin" })).toEqual({ role: "admin" });

    expect(parseSchema(transferEndpointSchema, { targetWorkspaceId: null, rotateOwnerToken: true })).toEqual({
      targetWorkspaceId: null,
      rotateOwnerToken: true,
    });

    expect(parseSchema(testAlertSchema, { webhookUrl: "https://example.com/alerts" })).toEqual({
      webhookUrl: "https://example.com/alerts",
    });
    expect(() => parseSchema(testAlertSchema, { webhookUrl: "not-a-url" })).toThrowError(HttpError);

    expect(parseSchema(acknowledgeEndpointAlertsSchema, { all: true })).toEqual({ all: true });
    expect(parseSchema(acknowledgeGlobalAlertsSchema, { endpointId: "ep_12345", type: "test" })).toEqual({
      endpointId: "ep_12345",
      type: "test",
    });
  });
});
