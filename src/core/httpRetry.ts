export const DEFAULT_USER_AGENT =
  "base-stock-sentinel-mcp/0.3.0 (+https://github.com/xgbtxy/base-stock-sentinel-mcp)";
export const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const CANCEL_WAIT_MS = 50;

const NETWORK_CAUSE_CODES = new Set([
  "ECONNRESET",
  "ETIMEDOUT",
  "EAI_AGAIN",
  "ECONNREFUSED",
  "ENOTFOUND",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_BODY_TIMEOUT",
  "UND_ERR_SOCKET",
]);

export function isTransientStatus(status: number): boolean {
  return status === 403 || status === 408 || status === 425 || status === 429 || status >= 500;
}

export class JsonParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "JsonParseError";
  }
}

export function isTransientFetchError(err: unknown, ownTimeoutAborted: boolean): boolean {
  if (!(err instanceof Error)) return false;
  if (err.name === "TimeoutError") return true;
  if (err.name === "AbortError") return ownTimeoutAborted;
  if (err instanceof JsonParseError) return true;
  if (err instanceof TypeError) {
    const cause = (err as Error & { cause?: { code?: unknown } }).cause;
    if (cause && typeof cause.code === "string") {
      return NETWORK_CAUSE_CODES.has(cause.code);
    }
    if (/^(?:fetch failed|failed to fetch|networkerror when attempting to fetch resource|load failed)$/i.test(err.message.trim())) {
      return true;
    }
  }
  return false;
}

export function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    const err = new Error("Retry sleep aborted");
    err.name = "AbortError";
    return Promise.reject(err);
  }
  return new Promise((resolve, reject) => {
    let onAbort: (() => void) | undefined;
    const timer = setTimeout(() => {
      if (onAbort && signal) signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    if (signal) {
      onAbort = () => {
        clearTimeout(timer);
        const err = new Error("Retry sleep aborted");
        err.name = "AbortError";
        reject(err);
      };
      signal.addEventListener("abort", onAbort, { once: true });
    }
  });
}

async function awaitBoundedCancel(cancelFn: () => unknown, waitMs = CANCEL_WAIT_MS): Promise<void> {
  let cancelPromise: Promise<unknown>;
  try {
    cancelPromise = Promise.resolve(cancelFn());
  } catch {
    return;
  }
  // Prevent unhandled rejections if cancel rejects after waitMs expires.
  void cancelPromise.catch(() => {});
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      cancelPromise.then(() => undefined, () => undefined),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, waitMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export function cancelResponseBody(res: Response, waitMs = CANCEL_WAIT_MS): Promise<void> {
  const cancel = res.body?.cancel;
  if (typeof cancel !== "function") return Promise.resolve();
  return awaitBoundedCancel(() => cancel.call(res.body), waitMs);
}

function createAbortError(label: string): Error {
  const err = new Error(`${label} aborted`);
  err.name = "AbortError";
  return err;
}

export async function readJsonWithAbort<T>(
  res: Response,
  signal: AbortSignal,
  label: string,
  maxBytes = MAX_RESPONSE_BYTES,
): Promise<T> {
  if (signal.aborted) {
    await cancelResponseBody(res);
    throw createAbortError(`${label} body read`);
  }

  const contentLengthRaw = typeof res.headers?.get === "function" ? res.headers.get("content-length") : null;
  if (contentLengthRaw !== null && contentLengthRaw.trim() !== "") {
    const contentLength = Number(contentLengthRaw);
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      await cancelResponseBody(res);
      throw new Error(`${label} response exceeded ${maxBytes} bytes`);
    }
  }

  const body = res.body as (ReadableStream<Uint8Array> & { getReader?: () => ReadableStreamDefaultReader<Uint8Array> }) | null;
  if (body && typeof body.getReader === "function") {
    const reader = body.getReader();
    let onAbort: (() => void) | undefined;
    const abortPromise = new Promise<never>((_, reject) => {
      onAbort = () => {
        void awaitBoundedCancel(() => reader.cancel());
        reject(createAbortError(`${label} body read`));
      };
      signal.addEventListener("abort", onAbort, { once: true });
    });
    if (signal.aborted) {
      onAbort?.();
    }
    const readAll = (async () => {
      const decoder = new TextDecoder();
      let text = "";
      let totalBytes = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (signal.aborted) {
          throw createAbortError(`${label} body read`);
        }
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > maxBytes) {
            throw new Error(`${label} response exceeded ${maxBytes} bytes`);
          }
          text += decoder.decode(value, { stream: true });
        }
      }
      text += decoder.decode();
      try {
        return JSON.parse(text) as T;
      } catch (err) {
        if (err instanceof SyntaxError) {
          throw new JsonParseError(`${label} invalid JSON: ${err.message}`);
        }
        throw err;
      }
    })();
    void readAll.catch(() => {});
    try {
      return await Promise.race([readAll, abortPromise]);
    } catch (err) {
      await awaitBoundedCancel(() => reader.cancel());
      throw err;
    } finally {
      if (onAbort) signal.removeEventListener("abort", onAbort);
    }
  }

  let onAbort: (() => void) | undefined;
  const abortPromise = new Promise<never>((_, reject) => {
    onAbort = () => {
      void cancelResponseBody(res);
      reject(createAbortError(`${label} body read`));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
  if (signal.aborted) {
    onAbort?.();
  }
  try {
    if (typeof (res as { text?: unknown }).text === "function") {
      const textPromise = Promise.resolve(res.text());
      void textPromise.catch(() => {});
      const text = await Promise.race([textPromise, abortPromise]);
      if (new TextEncoder().encode(text).byteLength > maxBytes) {
        throw new Error(`${label} response exceeded ${maxBytes} bytes`);
      }
      try {
        return JSON.parse(text) as T;
      } catch (err) {
        if (err instanceof SyntaxError) {
          throw new JsonParseError(`${label} invalid JSON: ${err.message}`);
        }
        throw err;
      }
    }
    const jsonPromise = Promise.resolve(res.json() as Promise<T>);
    void jsonPromise.catch(() => {});
    let data: T;
    try {
      data = await Promise.race([jsonPromise, abortPromise]);
    } catch (err) {
      if (err instanceof SyntaxError) {
        throw new JsonParseError(`${label} invalid JSON: ${err.message}`);
      }
      throw err;
    }
    const serialized = JSON.stringify(data);
    if (typeof serialized === "string" && new TextEncoder().encode(serialized).byteLength > maxBytes) {
      throw new Error(`${label} response exceeded ${maxBytes} bytes`);
    }
    return data;
  } catch (err) {
    await cancelResponseBody(res);
    throw err;
  } finally {
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
}

export async function fetchJsonWithRetry<T>(
  url: string,
  options: {
    fetcher: typeof fetch;
    timeoutMs: number;
    maxRetries: number;
    retryDelayMs: number;
    label: string;
    userAgent?: string;
    signal?: AbortSignal;
    deadlineMs?: number;
    maxBytes?: number;
  },
): Promise<{ ok: true; data: T } | { ok: false }> {
  const {
    fetcher,
    timeoutMs,
    maxRetries,
    retryDelayMs,
    label,
    userAgent = DEFAULT_USER_AGENT,
    signal: callerSignal,
    deadlineMs,
    maxBytes = MAX_RESPONSE_BYTES,
  } = options;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (callerSignal?.aborted) {
      return { ok: false };
    }
    const remainingBudgetMs = deadlineMs !== undefined ? deadlineMs - Date.now() : timeoutMs;
    if (remainingBudgetMs <= 0) {
      return { ok: false };
    }
    const attemptTimeoutMs = Math.max(1, Math.min(timeoutMs, remainingBudgetMs));
    const controller = new AbortController();
    let timedOut = false;
    const onCallerAbort = () => controller.abort();
    callerSignal?.addEventListener("abort", onCallerAbort, { once: true });
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, attemptTimeoutMs);

    let onFetchAbort: (() => void) | undefined;
    const abortFetchPromise = new Promise<never>((_, reject) => {
      onFetchAbort = () => reject(createAbortError(`${label} fetch`));
      if (controller.signal.aborted) {
        onFetchAbort();
        return;
      }
      controller.signal.addEventListener("abort", onFetchAbort, { once: true });
    });

    try {
      const fetchPromise = Promise.resolve(
        fetcher(url, {
          method: "GET",
          headers: { accept: "application/json", "user-agent": userAgent },
          signal: controller.signal,
        }),
      );
      void fetchPromise.then(
        (lateRes) => {
          if (controller.signal.aborted && lateRes) {
            void cancelResponseBody(lateRes);
          }
        },
        () => {},
      );
      const res = await Promise.race([fetchPromise, abortFetchPromise]);
      controller.signal.removeEventListener("abort", onFetchAbort!);
      if (res.ok) {
        if (deadlineMs !== undefined && Date.now() >= deadlineMs) {
          await cancelResponseBody(res);
          return { ok: false };
        }
        const data = await readJsonWithAbort<T>(res, controller.signal, label, maxBytes);
        return { ok: true, data };
      }
      await cancelResponseBody(res);
      if (!isTransientStatus(res.status) || attempt >= maxRetries) {
        return { ok: false };
      }
    } catch (err) {
      if (callerSignal?.aborted || !isTransientFetchError(err, timedOut) || attempt >= maxRetries) {
        return { ok: false };
      }
    } finally {
      clearTimeout(timer);
      if (onFetchAbort) controller.signal.removeEventListener("abort", onFetchAbort);
      callerSignal?.removeEventListener("abort", onCallerAbort);
    }

    const sleepMs = retryDelayMs * (attempt + 1);
    if (deadlineMs !== undefined && Date.now() + sleepMs >= deadlineMs) {
      return { ok: false };
    }
    try {
      await sleepWithAbort(sleepMs, callerSignal);
    } catch {
      return { ok: false };
    }
  }
  return { ok: false };
}

export function setBoundedCache<K, V>(cache: Map<K, V>, key: K, value: V, maxSize: number): void {
  if (maxSize <= 0) return;
  if (cache.has(key)) {
    cache.delete(key);
  } else if (cache.size >= maxSize) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) {
      cache.delete(oldestKey);
    }
  }
  cache.set(key, value);
}
