/**
 * Calm network-drop recovery utilities (Issue #20).
 * Retries transient network/upstream failures up to 3 times with gentle backoff
 * and never exposes raw JSON stack traces or secrets to the user.
 */

import type { ApiErrorShape } from "./types.ts";

export const CALM_RETRY_MESSAGE_GU = "એક પળ, નેટવર્ક ફરી જોડાઈ રહ્યું છે...";
export const CALM_RETRY_MESSAGE_EN = "One moment, reconnecting gently...";

const RETRYABLE_STATUSES = new Set([408, 429, 500, 502, 503, 504]);

export interface CalmRetryOptions {
  /** Number of retry attempts after the initial try. Defaults to 3. */
  maxRetries?: number;
  /** Base delay in ms for exponential backoff. Defaults to 250. */
  baseDelayMs?: number;
  /** Optional injected fetch implementation (used in tests). */
  fetchFn?: typeof fetch;
  /** Optional injected sleep implementation (used in tests). */
  sleepFn?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function isRetryableStatus(status: number): boolean {
  return RETRYABLE_STATUSES.has(status);
}

/**
 * Performs an HTTP fetch with up to `maxRetries` (default 3) retries for
 * transient network errors or retryable upstream HTTP status codes.
 */
export async function fetchWithCalmRetry(
  input: string | URL | Request,
  init?: RequestInit,
  options: CalmRetryOptions = {},
): Promise<Response> {
  const maxRetries = options.maxRetries ?? 3;
  const baseDelayMs = options.baseDelayMs ?? 250;
  const fetchFn = options.fetchFn ?? fetch;
  const sleepFn = options.sleepFn ?? defaultSleep;

  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const response = await fetchFn(input, init);
      if (!isRetryableStatus(response.status) || attempt === maxRetries) {
        return response;
      }
      // Drain body quietly before retrying so connections are released cleanly.
      try {
        await response.body?.cancel();
      } catch {
        // Ignore cancel errors on transient responses.
      }
    } catch (err) {
      lastError = err;
      if (attempt === maxRetries) {
        throw new CalmNetworkError(CALM_RETRY_MESSAGE_EN, lastError);
      }
    }

    const backoffMs = baseDelayMs * 2 ** attempt;
    await sleepFn(backoffMs);
  }

  throw new CalmNetworkError(CALM_RETRY_MESSAGE_EN, lastError);
}

export class CalmNetworkError extends Error {
  readonly code = "network_retry_exhausted";
  readonly recoverable = true;
  readonly cause: unknown;

  constructor(message = CALM_RETRY_MESSAGE_EN, cause?: unknown) {
    super(message);
    this.name = "CalmNetworkError";
    this.cause = cause;
  }
}

export function jsonResponse(body: unknown, status = 200, extraHeaders?: HeadersInit): Response {
  const headers = new Headers(extraHeaders);
  if (!headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json; charset=utf-8");
  }
  headers.set("Cache-Control", "no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  return new Response(JSON.stringify(body), { status, headers });
}

export function calmErrorResponse(
  code: string,
  message: string,
  status = 500,
  recoverable = true,
  extraHeaders?: HeadersInit,
): Response {
  const error: ApiErrorShape = { code, message, recoverable };
  return jsonResponse({ error }, status, extraHeaders);
}
