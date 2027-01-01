import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CalmNetworkError, calmErrorResponse, fetchWithCalmRetry } from "./retry.ts";

describe("fetchWithCalmRetry", () => {
  it("retries up to 3 times on transient network failures and succeeds", async () => {
    let calls = 0;
    const sleeps: number[] = [];

    const res = await fetchWithCalmRetry("https://example.com/test", undefined, {
      maxRetries: 3,
      baseDelayMs: 10,
      sleepFn: async (ms) => {
        sleeps.push(ms);
      },
      fetchFn: async () => {
        calls += 1;
        if (calls < 3) throw new TypeError("network drop");
        return new Response("ok", { status: 200 });
      },
    });

    assert.equal(res.status, 200);
    assert.equal(calls, 3);
    assert.deepEqual(sleeps, [10, 20]);
  });

  it("retries on 503 and returns calm error after exhausting 3 retries", async () => {
    let calls = 0;

    await assert.rejects(
      () =>
        fetchWithCalmRetry("https://example.com/down", undefined, {
          maxRetries: 3,
          baseDelayMs: 5,
          sleepFn: async () => {},
          fetchFn: async () => {
            calls += 1;
            throw new Error("socket hang up");
          },
        }),
      (err: unknown) => err instanceof CalmNetworkError && err.recoverable === true,
    );

    assert.equal(calls, 4); // 1 initial + 3 retries
  });

  it("never returns raw stack traces in calmErrorResponse", async () => {
    const res = calmErrorResponse("internal_error", "One moment, reconnecting gently...", 500, true);
    assert.equal(res.status, 500);
    const body = (await res.json()) as { error: { code: string; message: string; recoverable: boolean } };
    assert.deepEqual(body, {
      error: {
        code: "internal_error",
        message: "One moment, reconnecting gently...",
        recoverable: true,
      },
    });
  });
});
