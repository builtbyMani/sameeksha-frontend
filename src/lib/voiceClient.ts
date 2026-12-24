import { Directory, File, Paths, UploadType } from 'expo-file-system';
import { parseApiError } from './apiAdapter';
import { normalizeBaseUrl } from './apiClient';
import {
  buildVoiceQueryPayload,
  normalizeVoiceHealth,
  normalizeVoiceQueryResponse,
  VOICE_QUERY_TIMEOUT_MS,
  VOICE_STT_TIMEOUT_MS,
  type VoiceHealth,
  type VoiceLabs,
  type VoiceLanguage,
  type VoiceLastScan,
  type VoiceQueryResponse,
} from './voiceLogic';

const TTS_TIMEOUT_MS = 9000;
const HEALTH_TIMEOUT_MS = 3500;
const TTS_CACHE_PREFIX = 'sanjeevani-tts-';
let lastTtsCacheUri: string | null = null;

function extractVoiceErrorDetail(status: number, body: unknown): string {
  if (body && typeof body === 'object') {
    const rec = body as Record<string, unknown>;
    if (Array.isArray(rec.detail)) {
      return parseApiError(status, body).message;
    }
    if (typeof rec.detail === 'string' && rec.detail.trim()) return rec.detail.trim();
    if (typeof rec.reason === 'string' && rec.reason.trim()) return rec.reason.trim();
    if (typeof rec.error === 'string' && rec.error.trim()) return rec.error.trim();
  }
  return parseApiError(status, body).message;
}

function cleanupOldTtsFiles(keepUri?: string): void {
  // Remove previous tracked file first
  if (lastTtsCacheUri && lastTtsCacheUri !== keepUri) {
    try {
      const oldFile = new File(lastTtsCacheUri);
      if (oldFile.exists) oldFile.delete();
    } catch {
      // Best-effort cleanup only.
    }
    lastTtsCacheUri = null;
  }
  // Sweep any leftover files from prior sessions if Directory listing is available.
  try {
    const cacheDir = new Directory(Paths.cache);
    if (typeof cacheDir.list !== 'function') return;
    for (const item of cacheDir.list()) {
      if (item instanceof File && item.name.startsWith(TTS_CACHE_PREFIX)) {
        if (keepUri && item.uri === keepUri) continue;
        if (/\.(mp3|wav)$/i.test(item.name)) {
          try {
            item.delete();
          } catch {
            // ignore individual delete errors
          }
        }
      }
    }
  } catch {
    // Directory listing may be unavailable in test mocks or restricted sandboxes.
  }
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  externalSignal?: AbortSignal
): Promise<Response> {
  const controller = new AbortController();
  const onExternal = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener('abort', onExternal, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    if (externalSignal) externalSignal.removeEventListener('abort', onExternal);
  }
}

export async function fetchVoiceHealth(baseUrl: string): Promise<VoiceHealth> {
  const root = normalizeBaseUrl(baseUrl);
  try {
    const res = await fetchWithTimeout(
      `${root}/api/v1/demo/voice-health`,
      { method: 'GET' },
      HEALTH_TIMEOUT_MS
    );
    if (!res.ok) {
      console.warn('[voice-health]', res.status);
      return normalizeVoiceHealth(null);
    }
    const data = await res.json();
    return normalizeVoiceHealth(data);
  } catch (err) {
    console.warn('[voice-health] network', err instanceof Error ? err.message : String(err));
    return normalizeVoiceHealth(null);
  }
}

export async function prewarmVoice(baseUrl: string): Promise<void> {
  const root = normalizeBaseUrl(baseUrl);
  try {
    await fetchWithTimeout(
      `${root}/api/v1/demo/voice-prewarm`,
      { method: 'POST' },
      5000
    );
  } catch {
    // Best-effort warmup only.
  }
}

export interface QueryResult {
  data: VoiceQueryResponse | null;
  errorDetail: string | null;
}

export async function queryVoiceApi(
  baseUrl: string,
  params: {
    transcript: string;
    language: VoiceLanguage;
    regimenBrands: string[];
    lastScan: VoiceLastScan | null;
    labs: VoiceLabs;
    signal?: AbortSignal;
  }
): Promise<QueryResult> {
  const root = normalizeBaseUrl(baseUrl);
  const payload = buildVoiceQueryPayload(params);
  try {
    const res = await fetchWithTimeout(
      `${root}/api/v1/demo/voice-query`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      },
      VOICE_QUERY_TIMEOUT_MS,
      params.signal
    );
    if (!res.ok) {
      let errBody: unknown = null;
      try {
        errBody = await res.json();
      } catch {
        // non-JSON error body
      }
      const detail = extractVoiceErrorDetail(res.status, errBody);
      console.warn('[query_http]', res.status, detail);
      return { data: null, errorDetail: `[query_http ${res.status}] ${detail}` };
    }
    const body = await res.json();
    return { data: normalizeVoiceQueryResponse(body, params.language), errorDetail: null };
  } catch (err) {
    if (params.signal?.aborted) return { data: null, errorDetail: null };
    const isAbort = err instanceof Error && err.name === 'AbortError';
    console.warn('[query_http]', isAbort ? 'timeout' : 'network', err instanceof Error ? err.message : String(err));
    return {
      data: null,
      errorDetail: isAbort ? '[query_http timeout]' : '[query_http network]',
    };
  }
}

export interface SttResult {
  transcript: string | null;
  provider: string | null;
  status: number | null;
  errorDetail: string | null;
}

function normalizeFileUri(uri: string): string {
  if (/^(file|content):\/\//i.test(uri)) return uri;
  return `file://${uri}`;
}

function getHeaderCaseInsensitive(
  headers: Record<string, string> | undefined,
  target: string
): string | null {
  if (!headers) return null;
  const low = target.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === low) return v;
  }
  return null;
}

export async function transcribeVoiceApi(
  baseUrl: string,
  params: {
    audioUri: string;
    mimeType: string;
    fileName: string;
    language: VoiceLanguage;
    signal?: AbortSignal;
  }
): Promise<SttResult> {
  const root = normalizeBaseUrl(baseUrl);
  const url = `${root}/api/v1/demo/voice-stt`;
  const fileUri = normalizeFileUri(params.audioUri);

  const timeoutController = new AbortController();
  const onExternal = () => timeoutController.abort();
  if (params.signal) {
    if (params.signal.aborted) {
      return { transcript: null, provider: null, status: null, errorDetail: null };
    }
    params.signal.addEventListener('abort', onExternal, { once: true });
  }
  const timer = setTimeout(() => timeoutController.abort(), VOICE_STT_TIMEOUT_MS);

  try {
    // Use native expo-file-system multipart upload to bypass RN Android fetch/FormData bugs.
    const uploadRes = await new File(fileUri).upload(url, {
      httpMethod: 'POST',
      uploadType: UploadType.MULTIPART,
      fieldName: 'file',
      mimeType: params.mimeType || 'audio/mp4',
      parameters: { language: params.language },
      sessionType: 'foreground',
      signal: timeoutController.signal,
    });

    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = uploadRes.body ? (JSON.parse(uploadRes.body) as Record<string, unknown>) : null;
    } catch {
      parsed = null;
    }

    if (uploadRes.status < 200 || uploadRes.status >= 300) {
      const detail = extractVoiceErrorDetail(uploadRes.status, parsed);
      console.warn('[stt_http]', uploadRes.status, detail);
      return {
        transcript: null,
        provider: null,
        status: uploadRes.status,
        errorDetail: `STT HTTP ${uploadRes.status}: ${detail}`,
      };
    }

    const text = typeof parsed?.transcript === 'string' ? parsed.transcript.trim() : '';
    const provider =
      getHeaderCaseInsensitive(uploadRes.headers, 'X-Voice-Provider') ||
      (typeof parsed?.provider === 'string' ? parsed.provider : null);
    if (!text) {
      console.warn('[stt_http] empty transcript', uploadRes.body?.slice(0, 200));
      return {
        transcript: null,
        provider,
        status: uploadRes.status,
        errorDetail: 'No speech text returned by server.',
      };
    }
    return { transcript: text, provider, status: uploadRes.status, errorDetail: null };
  } catch (err) {
    if (params.signal?.aborted) {
      return { transcript: null, provider: null, status: null, errorDetail: null };
    }
    const rawMsg = err instanceof Error ? err.message : String(err);
    const isAbort = err instanceof Error && err.name === 'AbortError';
    console.warn('[stt_http]', isAbort ? 'timeout' : 'upload_error', fileUri, rawMsg);
    return {
      transcript: null,
      provider: null,
      status: null,
      errorDetail: isAbort
        ? 'Voice upload timed out. Please try a shorter question.'
        : `Voice upload failed: ${rawMsg}`,
    };
  } finally {
    clearTimeout(timer);
    if (params.signal) params.signal.removeEventListener('abort', onExternal);
  }
}

export interface TtsResult {
  uri: string | null;
  provider: string | null;
  errorDetail: string | null;
}

/**
 * POST /api/v1/demo/voice-tts — returns binary MP3 (audio/mpeg), NEVER JSON.
 * Writes bytes directly to Expo cache directory for playback via expo-audio.
 */
export async function synthesizeVoiceApi(
  baseUrl: string,
  params: {
    text: string;
    language: VoiceLanguage;
    signal?: AbortSignal;
  }
): Promise<TtsResult> {
  const trimmed = params.text.trim().slice(0, 600);
  if (!trimmed) return { uri: null, provider: null, errorDetail: '[tts_http] Empty text' };
  const root = normalizeBaseUrl(baseUrl);

  try {
    const res = await fetchWithTimeout(
      `${root}/api/v1/demo/voice-tts`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: trimmed, language: params.language }),
      },
      TTS_TIMEOUT_MS,
      params.signal
    );
    if (!res.ok) {
      let errBody: unknown = null;
      try {
        errBody = await res.json();
      } catch {
        // non-JSON body
      }
      const detail = extractVoiceErrorDetail(res.status, errBody);
      console.warn('[tts_http]', res.status, detail);
      return {
        uri: null,
        provider: null,
        errorDetail: `[tts_http ${res.status}] ${detail}`,
      };
    }

    const provider = res.headers.get('X-Voice-Provider');
    const contentType = (res.headers.get('Content-Type') || '').toLowerCase();
    if (!contentType.startsWith('audio/')) {
      console.warn('[tts_http] unexpected content-type:', contentType || '(missing)');
      return {
        uri: null,
        provider,
        errorDetail: `[tts_http] Unexpected response type (${contentType || 'unknown'})`,
      };
    }
    const ext = contentType.includes('wav') ? 'wav' : 'mp3';
    const buf = await res.arrayBuffer();
    if (!buf.byteLength) {
      console.warn('[tts_http] empty audio stream');
      return { uri: null, provider, errorDetail: '[tts_http] Empty audio response' };
    }

    cleanupOldTtsFiles();
    const target = new File(Paths.cache, `${TTS_CACHE_PREFIX}${Date.now()}.${ext}`);
    await target.write(new Uint8Array(buf));
    lastTtsCacheUri = target.uri;
    return { uri: target.uri, provider, errorDetail: null };
  } catch (err) {
    if (params.signal?.aborted) {
      return { uri: null, provider: null, errorDetail: null };
    }
    const isAbort = err instanceof Error && err.name === 'AbortError';
    console.warn('[tts_http]', isAbort ? 'timeout' : 'network', err instanceof Error ? err.message : String(err));
    return {
      uri: null,
      provider: null,
      errorDetail: isAbort ? '[tts_http timeout]' : `[tts_http] ${err instanceof Error ? err.message : 'network error'}`,
    };
  }
}
