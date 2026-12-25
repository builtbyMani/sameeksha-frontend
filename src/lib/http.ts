/**
 * Shared HTTP helpers for the API/voice clients.
 *
 * Pure module (no React Native / Expo imports) so timeout classification and
 * multipart construction stay unit-testable in Node with fakes.
 *
 * Why this exists: Expo SDK 58's `expo/fetch` rejects React Native
 * `{ uri, name, type }` FormData parts with
 * "Unsupported FormDataPart implementation", and its abort rejections are
 * not reliably `AbortError`. So multipart parts are built from real bytes
 * (see {@link appendLocalFilePart}) and timeout vs external-abort vs network
 * is classified from flags we track ourselves, never from `err.name` alone.
 */

export type HttpFailureKind = 'timeout' | 'aborted' | 'network' | 'client';

export class HttpRequestError extends Error {
  readonly kind: HttpFailureKind;
  readonly timeoutMs: number | null;

  constructor(kind: HttpFailureKind, message: string, timeoutMs: number | null = null) {
    super(message);
    this.name = 'HttpRequestError';
    this.kind = kind;
    this.timeoutMs = timeoutMs;
  }
}

export function isHttpRequestError(err: unknown): err is HttpRequestError {
  return err instanceof HttpRequestError;
}

/** Redact anything credential-shaped and cap length. Never log raw secrets. */
export function sanitizeErrorMessage(message: string): string {
  return message
    .replace(/([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)[^/@\s]+@/g, '$1[redacted]@')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]')
    .replace(
      /\b(api[_-]?key|access[_-]?token|auth[_-]?token|secret|password)\s*[:=]\s*[^\s,;]+/gi,
      '$1=[redacted]'
    )
    .trim()
    .slice(0, 300);
}

/** Real, sanitized message for any thrown value. */
export function errorMessage(err: unknown): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : err == null
          ? ''
          : String(err);
  return sanitizeErrorMessage(raw) || 'Unknown error';
}

export interface HttpFailure {
  kind: HttpFailureKind;
  /** Real underlying message (sanitized), never a generic placeholder. */
  message: string;
}

/**
 * Classify a failure from {@link fetchWithTimeout} (or any thrown value).
 * `HttpRequestError` kinds are authoritative; a bare `AbortError` with no
 * tracked timer is treated as an external abort.
 */
export function classifyHttpFailure(err: unknown): HttpFailure {
  if (isHttpRequestError(err)) {
    return { kind: err.kind, message: sanitizeErrorMessage(err.message) || err.kind };
  }
  if (err instanceof Error && err.name === 'AbortError') {
    return { kind: 'aborted', message: errorMessage(err) };
  }
  return { kind: 'network', message: errorMessage(err) };
}

export interface FetchWithTimeoutOptions {
  timeoutMs: number;
  /** External cancellation (e.g. user closed the modal / TTS race lost). */
  signal?: AbortSignal;
}

/**
 * Fetch with a hard timeout that covers BOTH the request and body
 * consumption: `consume` runs inside the timed window, so a response whose
 * headers arrive but whose body stalls still times out. Callers must read
 * the body (json/text/arrayBuffer) inside `consume` and do all other work
 * (file writes, normalization) after this resolves.
 *
 * Rejects with {@link HttpRequestError} whose `kind` distinguishes our own
 * timer (`timeout`) from the caller's signal (`aborted`) from a genuine
 * transport failure (`network`, carrying the real `err.message`) — even when
 * the underlying fetch rejects an abort with a non-`AbortError`.
 */
export async function fetchWithTimeout<T>(
  url: string,
  init: RequestInit,
  options: FetchWithTimeoutOptions,
  consume: (res: Response) => Promise<T>
): Promise<T> {
  const { signal } = options;
  const timeoutMs =
    Number.isFinite(options.timeoutMs) && options.timeoutMs > 0
      ? options.timeoutMs
      : null;

  if (signal?.aborted) {
    throw new HttpRequestError(
      'aborted',
      errorMessage(signal.reason) === 'Unknown error'
        ? 'Request aborted before it started'
        : errorMessage(signal.reason),
      timeoutMs
    );
  }

  const controller = new AbortController();
  let timedOut = false;
  let externallyAborted = false;
  let rejectAbort: (err: unknown) => void = () => undefined;
  const abortPromise = new Promise<never>((_resolve, reject) => {
    rejectAbort = reject;
  });

  const onExternalAbort = () => {
    externallyAborted = true;
    controller.abort();
    rejectAbort(
      new HttpRequestError(
        'aborted',
        errorMessage(signal?.reason) === 'Unknown error'
          ? 'Request aborted'
          : errorMessage(signal?.reason),
        timeoutMs
      )
    );
  };
  signal?.addEventListener('abort', onExternalAbort, { once: true });

  // After our timer fires, give the aborted operation a brief grace window
  // to reject with its real message (expo/fetch abort errors are not
  // reliably AbortError) so the timeout error can include it. If the body
  // is genuinely stalled, the grace expiry still bounds the wait.
  const TIMEOUT_GRACE_MS = 200;
  let graceTimer: ReturnType<typeof setTimeout> | null = null;
  const timer =
    timeoutMs == null
      ? null
      : setTimeout(() => {
          timedOut = true;
          controller.abort();
          graceTimer = setTimeout(() => {
            rejectAbort(
              new HttpRequestError(
                'timeout',
                `Request timed out after ${timeoutMs}ms`,
                timeoutMs
              )
            );
          }, TIMEOUT_GRACE_MS);
        }, timeoutMs);

  const operation = (async (): Promise<T> => {
    const res = await fetch(url, { ...init, signal: controller.signal });
    return consume(res);
  })();
  // If the abort race wins, the operation may still reject later; that
  // rejection must not surface as unhandled.
  operation.catch(() => undefined);

  try {
    const result = await Promise.race([operation, abortPromise]);
    if (timedOut) {
      throw new HttpRequestError(
        'timeout',
        `Request timed out after ${timeoutMs}ms`,
        timeoutMs
      );
    }
    return result;
  } catch (err) {
    if (isHttpRequestError(err)) throw err;
    if (timedOut) {
      throw new HttpRequestError(
        'timeout',
        `Request timed out after ${timeoutMs}ms (${errorMessage(err)})`,
        timeoutMs
      );
    }
    if (externallyAborted || signal?.aborted) {
      throw new HttpRequestError('aborted', errorMessage(err), timeoutMs);
    }
    if (err instanceof Error && err.name === 'AbortError') {
      throw new HttpRequestError('aborted', errorMessage(err), timeoutMs);
    }
    throw new HttpRequestError('network', errorMessage(err), timeoutMs);
  } finally {
    if (timer != null) clearTimeout(timer);
    if (graceTimer != null) clearTimeout(graceTimer);
    signal?.removeEventListener('abort', onExternalAbort);
  }
}

/**
 * Read a response body as JSON, returning `null` for empty/non-JSON bodies.
 * Body-read transport failures still throw (and are classified by
 * {@link fetchWithTimeout} when called inside its `consume`).
 */
export async function readResponseJson(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!text.trim()) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/**
 * Extract a human-readable detail from a backend error body: FastAPI
 * `detail` (string or 422 array), or `error` / `reason` / `message`.
 * Returns `null` when the body carries no usable detail.
 */
export function extractErrorDetail(body: unknown): string | null {
  if (typeof body === 'string') {
    const trimmed = body.trim();
    return trimmed ? sanitizeErrorMessage(trimmed) : null;
  }
  if (!body || typeof body !== 'object') return null;
  const rec = body as Record<string, unknown>;

  if (typeof rec.detail === 'string' && rec.detail.trim()) {
    return sanitizeErrorMessage(rec.detail);
  }
  if (Array.isArray(rec.detail) && rec.detail.length > 0) {
    const messages = rec.detail
      .map((entry) => {
        if (!entry || typeof entry !== 'object') return null;
        const e = entry as Record<string, unknown>;
        const loc = Array.isArray(e.loc)
          ? e.loc.filter((p) => p !== 'body').join('.')
          : '';
        const msg = typeof e.msg === 'string' ? e.msg : 'invalid value';
        return loc ? `${loc}: ${msg}` : msg;
      })
      .filter((x): x is string => Boolean(x));
    if (messages.length > 0) return sanitizeErrorMessage(messages.join('; '));
  }
  for (const key of ['error', 'reason', 'message'] as const) {
    const value = rec[key];
    if (typeof value === 'string' && value.trim()) {
      return sanitizeErrorMessage(value);
    }
    if (value && typeof value === 'object') {
      const nested = extractErrorDetail(value);
      if (nested) return nested;
    }
  }
  return null;
}

/** Strip path separators / quotes / control chars from an upload filename. */
export function safeUploadFileName(
  name: string | null | undefined,
  fallback: string
): string {
  const base = (name ?? '').split(/[\\/]/).pop() ?? '';
  const cleaned = base
    .replace(/["\u0000-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  return cleaned || fallback;
}

function safeMimeType(
  mimeType: string | null | undefined,
  fallback: string
): string {
  const candidate = (mimeType ?? '').split(';')[0].trim().toLowerCase();
  return /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/.test(candidate)
    ? candidate
    : fallback;
}

/**
 * Structural subset of `expo-file-system`'s `File` (which implements the
 * Blob interface and exposes `bytes()`), kept structural so this module
 * stays free of Expo imports.
 */
export interface LocalFileLike {
  readonly name?: string;
  readonly type?: string;
  readonly size?: number;
  readonly exists?: boolean;
  bytes(): Promise<Uint8Array>;
}

export interface AppendLocalFileOptions {
  /** Preferred multipart filename; sanitized, falls back to the file's name. */
  fileName?: string;
  /** Preferred part Content-Type; falls back to the file's type. */
  mimeType?: string;
  /** Fallback filename when neither option nor file provides one. */
  fallbackFileName: string;
  /** Reject locally (kind `client`) instead of uploading an oversized part. */
  maxBytes?: number;
}

export interface AppendedFilePart {
  fileName: string;
  mimeType: string;
  byteLength: number;
}

/**
 * Append a local file to `form` as an Expo SDK 58 bytes-backed part.
 *
 * Never use the React Native `{ uri, name, type }` part shape: Expo SDK 58
 * `expo/fetch` throws "Unsupported FormDataPart implementation" for it
 * before any request leaves the device. Also never use
 * `new Blob([uint8Array])`: React Native's Blob constructor rejects
 * ArrayBuffer/ArrayBufferView parts. `expo/fetch` explicitly accepts an
 * object with `name`, `type`, and `bytes()` (the shape implemented by
 * `expo-file-system`'s File), and uses name/type for multipart headers.
 * Do NOT set a manual `Content-Type` header on the request — fetch adds
 * the multipart boundary.
 *
 * Throws {@link HttpRequestError} with kind `client` (carrying the real
 * underlying message) when the file is missing, empty, or oversized.
 */
export async function appendLocalFilePart(
  form: FormData,
  field: string,
  file: LocalFileLike,
  options: AppendLocalFileOptions
): Promise<AppendedFilePart> {
  const fileName = safeUploadFileName(
    options.fileName || file.name,
    options.fallbackFileName
  );
  const mimeType = safeMimeType(
    options.mimeType || file.type,
    'application/octet-stream'
  );

  if (file.exists === false) {
    throw new HttpRequestError('client', `Local file not found: ${fileName}`);
  }
  if (
    options.maxBytes != null &&
    typeof file.size === 'number' &&
    Number.isFinite(file.size) &&
    file.size > options.maxBytes
  ) {
    throw new HttpRequestError(
      'client',
      `Local file ${fileName} is ${file.size} bytes, over the ${options.maxBytes}-byte limit`
    );
  }

  let bytes: Uint8Array;
  try {
    bytes = await file.bytes();
  } catch (err) {
    throw new HttpRequestError(
      'client',
      `Could not read local file ${fileName}: ${errorMessage(err)}`
    );
  }
  if (!bytes || bytes.byteLength === 0) {
    throw new HttpRequestError('client', `Local file is empty: ${fileName}`);
  }
  if (options.maxBytes != null && bytes.byteLength > options.maxBytes) {
    throw new HttpRequestError(
      'client',
      `Local file ${fileName} is ${bytes.byteLength} bytes, over the ${options.maxBytes}-byte limit`
    );
  }

  const part = {
    name: fileName,
    type: mimeType,
    bytes: async () => bytes,
  };
  form.append(field, part as unknown as Blob);
  return { fileName, mimeType, byteLength: bytes.byteLength };
}
