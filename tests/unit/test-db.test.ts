import { describe, expect, it } from "vitest";
import {
  DEFAULT_TEST_DATABASE_URL,
  databaseNameFromUrl,
  isTestDatabaseName,
  resolveTestDatabaseUrl,
} from "../../scripts/test-db.mjs";

describe("isolated test database resolution", () => {
  it("ignores DATABASE_URL and defaults to the isolated hooktrace_test database", () => {
    expect(
      resolveTestDatabaseUrl({
        DATABASE_URL: "postgresql://hooktrace:hooktrace@127.0.0.1:54329/hooktrace?schema=public",
      }),
    ).toBe(DEFAULT_TEST_DATABASE_URL);
  });

  it("accepts a dedicated TEST_DATABASE_URL ending with _test, -test, or equal to test", () => {
    const custom = "postgresql://ci:ci@localhost:5432/hooktrace_ci_test?schema=public";
    expect(
      resolveTestDatabaseUrl({
        DATABASE_URL: "postgresql://prod:prod@db.example.com:5432/hooktrace?schema=public",
        TEST_DATABASE_URL: custom,
      }),
    ).toBe(custom);

    expect(isTestDatabaseName("hooktrace_test")).toBe(true);
    expect(isTestDatabaseName("hooktrace-test")).toBe(true);
    expect(isTestDatabaseName("test")).toBe(true);
    expect(isTestDatabaseName("hooktrace")).toBe(false);
    expect(isTestDatabaseName("production")).toBe(false);
    expect(isTestDatabaseName("testing")).toBe(false);
  });

  it("rejects non-test database names and invalid URLs", () => {
    expect(() =>
      resolveTestDatabaseUrl({
        TEST_DATABASE_URL: "postgresql://hooktrace:hooktrace@127.0.0.1:54329/hooktrace?schema=public",
      }),
    ).toThrow(/non-test database/i);

    expect(() =>
      resolveTestDatabaseUrl({
        TEST_DATABASE_URL: "mysql://user:pw@localhost:3306/hooktrace_test",
      }),
    ).toThrow(/valid postgres/i);

    expect(() =>
      resolveTestDatabaseUrl({
        TEST_DATABASE_URL: "postgresql://user:pw@localhost:5432/",
      }),
    ).toThrow(/valid postgres/i);

    expect(databaseNameFromUrl("not-a-url")).toBeNull();
  });

  it("rejects TEST_DATABASE_URL when it matches DATABASE_URL even with reordered query params", () => {
    expect(() =>
      resolveTestDatabaseUrl({
        DATABASE_URL: "postgresql://ci:ci@localhost:5432/hooktrace_test?schema=public&sslmode=disable",
        TEST_DATABASE_URL: "postgresql://ci:ci@localhost:5432/hooktrace_test?sslmode=disable&schema=public",
      }),
    ).toThrow(/matches DATABASE_URL/i);
  });

  it("forces the active Vitest DATABASE_URL to an isolated test database", () => {
    const dbName = databaseNameFromUrl(process.env.DATABASE_URL ?? "");
    expect(dbName).not.toBeNull();
    expect(isTestDatabaseName(dbName!)).toBe(true);
  });
});
