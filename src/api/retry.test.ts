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

  it("retries retryable HTTP statuses (429/503), ignores body.cancel errors, and returns last response after maxRetries", async () => {
    let calls = 0;
    const sleeps: number[] = [];

    const res = await fetchWithCalmRetry("https://example.com/flaky", undefined, {
      maxRetries: 3,
      baseDelayMs: 5,
      sleepFn: async (ms) => {
        sleeps.push(ms);
      },
      fetchFn: async () => {
        calls += 1;
        if (calls === 1) {
          // Simulate body.cancel() throwing on a 429 response.
          const stream = new ReadableStream({
            start(controller) {
              controller.enqueue(new Uint8Array([1, 2, 3]));
            },
            cancel() {
              throw new Error("cancel failed");
            },
          });
          return new Response(stream, { status: 429 });
        }
        if (calls === 2) {
          return new Response("busy", { status: 503 });
        }
        return new Response("recovered", { status: 200 });
      },
    });

    assert.equal(res.status, 200);
    assert.equal(calls, 3);
    assert.deepEqual(sleeps, [5, 10]);

    // Exhausted retries on HTTP 503 returns the final 503 response cleanly.
    let alwaysCalls = 0;
    const stillDown = await fetchWithCalmRetry("https://example.com/always503", undefined, {
      maxRetries: 2,
      baseDelayMs: 1,
      sleepFn: async () => {},
      fetchFn: async () => {
        alwaysCalls += 1;
        return new Response("down", { status: 503 });
      },
    });
    assert.equal(stillDown.status, 503);
    assert.equal(alwaysCalls, 3);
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
