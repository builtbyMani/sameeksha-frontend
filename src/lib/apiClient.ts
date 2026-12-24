import { Platform } from 'react-native';
import { File, UploadType } from 'expo-file-system';
import * as ImageManipulator from 'expo-image-manipulator';
import {
  buildOfflineFallbackEvaluation,
  buildSafeLabs,
  normalizeEvaluateResponse,
  normalizeHealth,
  parseApiError,
  validateEvaluateRequest,
  type ApiLabs,
  type NormalizedEvaluation,
  type NormalizedHealth,
  type ParsedApiError,
} from './apiAdapter';
import { scrubLadip } from './scrub';

export const OCR_TIMEOUT_MS = 30_000;
export const HEALTH_TIMEOUT_MS = 4_000;
export const EVAL_TIMEOUT_MS = 8_000;
export const MAX_IMAGE_LONG_SIDE = 1600;

export function getDefaultApiBaseUrl(): string {
  const envUrl = process.env.EXPO_PUBLIC_API_URL;
  if (envUrl && envUrl.trim()) return envUrl.trim().replace(/\/+$/, '');
  return Platform.OS === 'android' ? 'http://10.0.2.2:8000' : 'http://localhost:8000';
}

export function normalizeBaseUrl(url: string): string {
  const cleaned = url.trim().replace(/\/+$/, '');
  if (!cleaned) return getDefaultApiBaseUrl();
  if (/^https?:\/\//i.test(cleaned)) return cleaned;
  return `http://${cleaned}`;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  externalSignal?: AbortSignal
): Promise<Response> {
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
  }
}

async function safeJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

export async function fetchBackendHealth(baseUrl: string): Promise<NormalizedHealth> {
  const root = normalizeBaseUrl(baseUrl);
  const [healthRes, scanRes] = await Promise.allSettled([
    fetchWithTimeout(`${root}/api/v1/health`, { method: 'GET' }, HEALTH_TIMEOUT_MS),
    fetchWithTimeout(`${root}/api/v1/demo/scan-health`, { method: 'GET' }, HEALTH_TIMEOUT_MS),
  ]);

  const healthBody =
    healthRes.status === 'fulfilled' && healthRes.value.ok
      ? await safeJson(healthRes.value)
      : null;
  const scanBody =
    scanRes.status === 'fulfilled' && scanRes.value.ok
      ? await safeJson(scanRes.value)
      : null;

  return normalizeHealth(healthBody, scanBody);
}

export async function evaluateRegimenApi(
  baseUrl: string,
  params: {
    caseId?: string;
    baseline?: string[];
    additions?: string[];
    drugs?: string[];
    labs: ApiLabs;
    baselineReviewed: boolean;
  }
): Promise<{ evaluation: NormalizedEvaluation; error: ParsedApiError | null }> {
  const validationError = validateEvaluateRequest(params);
  if (validationError) {
    return {
      evaluation: buildOfflineFallbackEvaluation(
        params.baseline || params.drugs || [],
        params.additions || [],
        params.labs,
        params.baselineReviewed
      ),
      error: { status: 422, code: 'CLIENT_VALIDATION', message: validationError },
    };
  }

  const root = normalizeBaseUrl(baseUrl);
  const payload: Record<string, unknown> = {
    baseline: params.baseline || [],
    additions: params.additions || [],
    labs: buildSafeLabs(params.labs),
    baseline_reviewed: params.baselineReviewed,
  };
  if (params.caseId) payload.case_id = params.caseId;
  if (params.drugs && params.drugs.length > 0) payload.drugs = params.drugs;

  try {
    const res = await fetchWithTimeout(
      `${root}/api/v1/demo/evaluate`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      EVAL_TIMEOUT_MS
    );
    const body = await safeJson(res);
    if (!res.ok) {
      return {
        evaluation: buildOfflineFallbackEvaluation(
          params.baseline || params.drugs || [],
          params.additions || [],
          params.labs,
          params.baselineReviewed
        ),
        error: parseApiError(res.status, body),
      };
    }
    return { evaluation: normalizeEvaluateResponse(body), error: null };
  } catch {
    return {
      evaluation: buildOfflineFallbackEvaluation(
        params.baseline || params.drugs || [],
        params.additions || [],
        params.labs,
        params.baselineReviewed
      ),
      error: null,
    };
  }
}

export interface ScanSalt {
  inn: string;
  dose_mg: number | null;
}

export interface ScanCandidate {
  brand: string;
  kind: 'brand' | 'salt';
  salts: ScanSalt[];
  score: number | null;
  margin: number | null;
  tier: string;
  systemic: boolean;
  ocr_confidence: number | null;
  matched_text?: string;
  composition?: string;
  flags: string[];
}

export interface ScanMention {
  mention_key: string;
  brand: string;
  kind: 'brand' | 'salt';
  systemic: boolean;
  tier: string;
  score: number | null;
  matched_text?: string;
  alternatives: string[];
  confirmed: boolean;
}

export interface ScanStripResult {
  status: string;
  requiresConfirmation: boolean;
  banner: string | null;
  detail: string | null;
  candidates: ScanCandidate[];
  mentions: ScanMention[];
  topicalNotAssessed: Array<{
    brand: string;
    salts: ScanSalt[];
    reason: string;
  }>;
  matchedAll: Array<{ brand: string; kind: string; salts: ScanSalt[] }>;
  evaluation: NormalizedEvaluation | null;
  elapsedMs: number | null;
  matcherProvenance: string | null;
  degraded: boolean;
  countsAreComputed: boolean;
  error: ParsedApiError | null;
  timedOut: boolean;
  aborted: boolean;
}

export interface PreparedStripImage {
  uri: string;
  width: number;
  height: number;
}

/**
 * Resize captured/picked strip photo to <= 1600px on the long side before multipart upload.
 */
export async function prepareStripImage(
  uri: string,
  width?: number,
  height?: number
): Promise<PreparedStripImage> {
  if (width && height) {
    const actions: ImageManipulator.Action[] = [];
    const longSide = Math.max(width, height);
    if (longSide > MAX_IMAGE_LONG_SIDE) {
      if (width >= height) actions.push({ resize: { width: MAX_IMAGE_LONG_SIDE } });
      else actions.push({ resize: { height: MAX_IMAGE_LONG_SIDE } });
    }
    const out = await ImageManipulator.manipulateAsync(uri, actions, {
      compress: 0.7,
      format: ImageManipulator.SaveFormat.JPEG,
    });
    return { uri: out.uri, width: out.width, height: out.height };
  }

  // Dimensions omitted: convert first to read real size without upscaling small photos.
  const first = await ImageManipulator.manipulateAsync(uri, [], {
    compress: 0.7,
    format: ImageManipulator.SaveFormat.JPEG,
  });
  const longSide = Math.max(first.width || 0, first.height || 0);
  if (longSide > MAX_IMAGE_LONG_SIDE) {
    const resizeAction: ImageManipulator.Action =
      first.width >= first.height
        ? { resize: { width: MAX_IMAGE_LONG_SIDE } }
        : { resize: { height: MAX_IMAGE_LONG_SIDE } };
    const out = await ImageManipulator.manipulateAsync(first.uri, [resizeAction], {
      compress: 0.7,
      format: ImageManipulator.SaveFormat.JPEG,
    });
    return { uri: out.uri, width: out.width, height: out.height };
  }
  return { uri: first.uri, width: first.width, height: first.height };
}

function normalizeScanResponse(raw: unknown): ScanStripResult {
  const data = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const prov = (data.provenance && typeof data.provenance === 'object'
    ? data.provenance
    : {}) as Record<string, unknown>;

  const candidates: ScanCandidate[] = (Array.isArray(data.candidates) ? data.candidates : [])
    .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
    .map((c) => ({
      brand: scrubLadip(String(c.brand ?? '')),
      kind: c.kind === 'salt' ? ('salt' as const) : ('brand' as const),
      salts: (Array.isArray(c.salts) ? c.salts : [])
        .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
        .map((s) => ({
          inn: String(s.inn ?? '').toLowerCase(),
          dose_mg: typeof s.dose_mg === 'number' && Number.isFinite(s.dose_mg) ? s.dose_mg : null,
        })),
      score: typeof c.score === 'number' ? c.score : null,
      margin: typeof c.margin === 'number' ? c.margin : null,
      tier: String(c.tier ?? 'verify'),
      systemic: c.systemic !== false,
      ocr_confidence: typeof c.ocr_confidence === 'number' ? c.ocr_confidence : null,
      matched_text: typeof c.matched_text === 'string' ? c.matched_text : undefined,
      composition: typeof c.composition === 'string' ? c.composition : undefined,
      flags: Array.isArray(c.flags) ? c.flags.map(String) : [],
    }))
    .filter((c) => c.brand.length > 0);

  const mentions: ScanMention[] = (Array.isArray(data.mentions) ? data.mentions : [])
    .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
    .map((m) => ({
      mention_key: String(m.mention_key ?? ''),
      brand: scrubLadip(String(m.brand ?? '')),
      kind: m.kind === 'salt' ? 'salt' : 'brand',
      systemic: m.systemic !== false,
      tier: String(m.tier ?? 'verify'),
      score: typeof m.score === 'number' ? m.score : null,
      matched_text: typeof m.matched_text === 'string' ? m.matched_text : undefined,
      alternatives: Array.isArray(m.alternatives) ? m.alternatives.map((a) => scrubLadip(String(a))) : [],
      confirmed: Boolean(m.confirmed),
    }));

  const topicalNotAssessed = (
    Array.isArray(data.topical_not_assessed) ? data.topical_not_assessed : []
  )
    .filter((t): t is Record<string, unknown> => Boolean(t && typeof t === 'object'))
    .map((t) => ({
      brand: scrubLadip(String(t.brand ?? 'Topical product')),
      salts: (Array.isArray(t.salts) ? t.salts : [])
        .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
        .map((s) => ({
          inn: String(s.inn ?? '').toLowerCase(),
          dose_mg: typeof s.dose_mg === 'number' ? s.dose_mg : null,
        })),
      reason: scrubLadip(
        typeof t.reason === 'string'
          ? t.reason
          : 'topical/non-systemic — not assessed for systemic interactions'
      ),
    }));

  const matchedAll = (Array.isArray(data.matched_all) ? data.matched_all : [])
    .filter((m): m is Record<string, unknown> => Boolean(m && typeof m === 'object'))
    .map((m) => ({
      brand: scrubLadip(String(m.brand ?? '')),
      kind: String(m.kind ?? 'brand'),
      salts: (Array.isArray(m.salts) ? m.salts : [])
        .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
        .map((s) => ({
          inn: String(s.inn ?? '').toLowerCase(),
          dose_mg: typeof s.dose_mg === 'number' ? s.dose_mg : null,
        })),
    }));

  const evaluation =
    data.evaluation && typeof data.evaluation === 'object'
      ? normalizeEvaluateResponse(data.evaluation)
      : null;

  return {
    status: String(data.status ?? 'UNASSESSED'),
    requiresConfirmation: Boolean(data.requires_confirmation),
    banner: typeof data.banner === 'string' ? scrubLadip(data.banner) : null,
    detail: typeof data.detail === 'string' ? scrubLadip(data.detail) : null,
    candidates,
    mentions,
    topicalNotAssessed,
    matchedAll,
    evaluation,
    elapsedMs: typeof prov.elapsed_ms === 'number' ? prov.elapsed_ms : null,
    matcherProvenance:
      typeof prov.matcher_provenance === 'string' ? prov.matcher_provenance : null,
    degraded: Boolean(prov.degraded),
    countsAreComputed: Boolean(data.counts_are_computed),
    error: null,
    timedOut: false,
    aborted: false,
  };
}

/**
 * POST /api/v1/demo/scan-strip with 30s timeout and strict confirm re-POST support.
 */
export async function scanStripApi(
  baseUrl: string,
  params: {
    imageUri: string;
    fileName?: string;
    mimeType?: string;
    baseline: string[];
    labs: ApiLabs;
    confirmBrands?: string[];
    signal?: AbortSignal;
  }
): Promise<ScanStripResult> {
  const root = normalizeBaseUrl(baseUrl);
  const url = `${root}/api/v1/demo/scan-strip`;
  const fileUri = /^(file|content):\/\//i.test(params.imageUri)
    ? params.imageUri
    : `file://${params.imageUri}`;
  const parameters: Record<string, string> = {
    baseline: JSON.stringify(params.baseline),
    labs: JSON.stringify(buildSafeLabs(params.labs)),
  };
  if (params.confirmBrands && params.confirmBrands.length > 0) {
    // Backend accepts single brand or comma-separated multiple systemic brands.
    parameters.confirm_brand = params.confirmBrands.join(',');
  }

  const timeoutController = new AbortController();
  const onExternal = () => timeoutController.abort();
  if (params.signal) {
    if (params.signal.aborted) {
      return {
        status: 'CANCELLED',
        requiresConfirmation: false,
        banner: null,
        detail: 'Scan cancelled.',
        candidates: [],
        mentions: [],
        topicalNotAssessed: [],
        matchedAll: [],
        evaluation: null,
        elapsedMs: null,
        matcherProvenance: null,
        degraded: true,
        countsAreComputed: false,
        error: { status: 0, code: 'CANCELLED', message: 'Scan cancelled.' },
        timedOut: false,
        aborted: true,
      };
    }
    params.signal.addEventListener('abort', onExternal, { once: true });
  }
  const timer = setTimeout(() => timeoutController.abort(), OCR_TIMEOUT_MS);

  try {
    // Native expo-file-system multipart upload avoids RN Android fetch/FormData issues.
    const uploadRes = await new File(fileUri).upload(url, {
      httpMethod: 'POST',
      uploadType: UploadType.MULTIPART,
      fieldName: 'file',
      mimeType: params.mimeType || 'image/jpeg',
      parameters,
      sessionType: 'foreground',
      signal: timeoutController.signal,
    });
    let body: unknown = null;
    try {
      body = uploadRes.body ? JSON.parse(uploadRes.body) : null;
    } catch {
      body = null;
    }
    if (uploadRes.status < 200 || uploadRes.status >= 300) {
      const err = parseApiError(uploadRes.status, body);
      console.warn('[scan_http]', uploadRes.status, err.code, err.message);
      const userMessage =
        uploadRes.status === 413
          ? 'Photo is too large (max 8 MB). Please retake or pick a smaller photo. [scan_http 413]'
          : uploadRes.status === 422
          ? `${err.message} [scan_http 422]`
          : uploadRes.status === 503
          ? `${err.message || 'Could not reach scanner service (HTTP 503).'} [scan_http 503]`
          : `${err.message} [scan_http ${uploadRes.status}]`;
      return {
        status: err.code,
        requiresConfirmation: false,
        banner: null,
        detail: userMessage,
        candidates: [],
        mentions: [],
        topicalNotAssessed: [],
        matchedAll: [],
        evaluation: null,
        elapsedMs: null,
        matcherProvenance: null,
        degraded: true,
        countsAreComputed: false,
        error: { ...err, message: userMessage },
        timedOut: false,
        aborted: false,
      };
    }
    return normalizeScanResponse(body);
  } catch (err) {
    const abortedByUser = Boolean(params.signal?.aborted);
    const isAbort = err instanceof Error && err.name === 'AbortError';
    const rawMsg = err instanceof Error ? err.message : String(err);
    console.warn(
      '[scan_http]',
      abortedByUser ? 'cancelled' : isAbort ? 'timeout_30s' : 'upload_error',
      fileUri,
      rawMsg
    );
    const detail = abortedByUser
      ? 'Scan cancelled.'
      : isAbort
      ? 'Scan timed out after 30 seconds. Try a clearer photo in bright light. [scan_http timeout]'
      : `Could not reach scanner (${rawMsg}). Check your Wi-Fi and server address. [scan_http network]`;
    return {
      status: abortedByUser ? 'CANCELLED' : isAbort ? 'TIMEOUT' : 'NETWORK_ERROR',
      requiresConfirmation: false,
      banner: null,
      detail,
      candidates: [],
      mentions: [],
      topicalNotAssessed: [],
      matchedAll: [],
      evaluation: null,
      elapsedMs: null,
      matcherProvenance: null,
      degraded: true,
      countsAreComputed: false,
      error: {
        status: 0,
        code: abortedByUser ? 'CANCELLED' : isAbort ? 'TIMEOUT' : 'NETWORK_ERROR',
        message: detail,
      },
      timedOut: isAbort && !abortedByUser,
      aborted: abortedByUser,
    };
  } finally {
    clearTimeout(timer);
    if (params.signal) params.signal.removeEventListener('abort', onExternal);
  }
}
