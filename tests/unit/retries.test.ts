import { describe, expect, it } from "vitest";
import { HttpError } from "../../src/lib/http";
import { computeBackoffDelaySeconds, isReplayFailure } from "../../src/lib/retries";
import { parseSchema, replaySchema, updateEndpointSchema } from "../../src/lib/validation";

describe("scheduled retries backoff and validation", () => {
  it("computes fixed and exponential backoff delays with caps", () => {
    expect(
      computeBackoffDelaySeconds({
        strategy: "fixed",
        initialDelaySeconds: 30,
        maxDelaySeconds: 300,
        failedAttempts: 1,
      }),
    ).toBe(30);
    expect(
      computeBackoffDelaySeconds({
        strategy: "fixed",
        initialDelaySeconds: 30,
        maxDelaySeconds: 300,
        failedAttempts: 4,
      }),
    ).toBe(30);

    expect(
      computeBackoffDelaySeconds({
        strategy: "exponential",
        initialDelaySeconds: 10,
        maxDelaySeconds: 60,
        failedAttempts: 1,
      }),
    ).toBe(10);
    expect(
      computeBackoffDelaySeconds({
        strategy: "exponential",
        initialDelaySeconds: 10,
        maxDelaySeconds: 60,
        failedAttempts: 2,
      }),
    ).toBe(20);
    expect(
      computeBackoffDelaySeconds({
        strategy: "exponential",
        initialDelaySeconds: 10,
        maxDelaySeconds: 60,
        failedAttempts: 3,
      }),
    ).toBe(40);
    expect(
      computeBackoffDelaySeconds({
        strategy: "exponential",
        initialDelaySeconds: 10,
        maxDelaySeconds: 60,
        failedAttempts: 4,
      }),
    ).toBe(60);
    expect(
      computeBackoffDelaySeconds({
        strategy: "exponential",
        initialDelaySeconds: 10,
        maxDelaySeconds: 60,
        failedAttempts: 50,
      }),
    ).toBe(60);
  });

  it("classifies failed vs succeeded replay outcomes", () => {
    expect(isReplayFailure({ error: "timeout", responseStatus: null })).toBe(true);
    expect(isReplayFailure({ error: null, responseStatus: null })).toBe(true);
    expect(isReplayFailure({ error: null, responseStatus: 500 })).toBe(true);
    expect(isReplayFailure({ error: null, responseStatus: 404 })).toBe(true);
    expect(isReplayFailure({ error: null, responseStatus: 200 })).toBe(false);
    expect(isReplayFailure({ error: null, responseStatus: 204 })).toBe(false);
  });

  it("validates replay and endpoint retry schemas", () => {
    const parsedReplay = parseSchema(replaySchema, {
      targetUrl: "https://example.com/hook",
      retry: {
        maxAttempts: 4,
        backoffStrategy: "fixed",
        initialDelaySeconds: 15,
        maxDelaySeconds: 120,
      },
    });
    expect(parsedReplay.retry).toEqual({
      maxAttempts: 4,
      backoffStrategy: "fixed",
      initialDelaySeconds: 15,
      maxDelaySeconds: 120,
    });

    expect(() =>
      parseSchema(replaySchema, {
        targetUrl: "https://example.com/hook",
        retry: { maxAttempts: 11, backoffStrategy: "exponential", initialDelaySeconds: 10, maxDelaySeconds: 60 },
      }),
    ).toThrowError(HttpError);

    expect(() =>
      parseSchema(updateEndpointSchema, { retryInitialDelaySeconds: 2 }),
    ).toThrowError(HttpError);

    expect(
      parseSchema(updateEndpointSchema, {
        retryMaxAttempts: 5,
        retryBackoffStrategy: "exponential",
        retryInitialDelaySeconds: 10,
        retryMaxDelaySeconds: 600,
      }),
    ).toEqual({
      retryMaxAttempts: 5,
      retryBackoffStrategy: "exponential",
      retryInitialDelaySeconds: 10,
      retryMaxDelaySeconds: 600,
    });
  });
});
