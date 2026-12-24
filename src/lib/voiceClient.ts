import { File, Paths } from 'expo-file-system';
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

const TTS_TIMEOUT_MS = 5000;
const HEALTH_TIMEOUT_MS = 3500;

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
      let detail = `HTTP ${res.status}`;
      try {
        const errBody = (await res.json()) as { detail?: string; error?: string };
        detail = errBody.detail || errBody.error || detail;
      } catch {
        // non-JSON error body
      }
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
  const form = new FormData();
  // Do NOT set Content-Type manually — React Native must add multipart boundary.
  form.append('file', {
    uri: params.audioUri,
    name: params.fileName,
    type: params.mimeType,
  } as unknown as Blob);
  form.append('language', params.language);

  try {
    const res = await fetchWithTimeout(
      `${root}/api/v1/demo/voice-stt`,
      { method: 'POST', body: form },
      VOICE_STT_TIMEOUT_MS,
      params.signal
    );
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const errBody = (await res.json()) as { reason?: string; error?: string; detail?: string };
        detail = errBody.detail || errBody.reason || errBody.error || detail;
      } catch {
        // non-JSON body
      }
      console.warn('[stt_http]', res.status, detail);
      return {
        transcript: null,
        provider: null,
        status: res.status,
        errorDetail: `[stt_http ${res.status}] ${detail}`,
      };
    }
    const body = (await res.json()) as { transcript?: string; provider?: string };
    const text = typeof body.transcript === 'string' ? body.transcript.trim() : '';
    const provider = res.headers.get('X-Voice-Provider') || body.provider || null;
    if (!text) {
      return {
        transcript: null,
        provider,
        status: res.status,
        errorDetail: '[stt_http empty] No speech text returned',
      };
    }
    return { transcript: text, provider, status: res.status, errorDetail: null };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    console.warn('[stt_http]', isAbort ? 'timeout' : 'network', err instanceof Error ? err.message : String(err));
    return {
      transcript: null,
      provider: null,
      status: null,
      errorDetail: isAbort ? '[stt_http timeout]' : '[stt_http network]',
    };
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
      let detail = `HTTP ${res.status}`;
      try {
        const errBody = (await res.json()) as { reason?: string; error?: string; detail?: string };
        detail = errBody.detail || errBody.reason || errBody.error || detail;
      } catch {
        // non-JSON body
      }
      console.warn('[tts_http]', res.status, detail);
      return {
        uri: null,
        provider: null,
        errorDetail: `[tts_http ${res.status}] ${detail}`,
      };
    }

    const provider = res.headers.get('X-Voice-Provider');
    const contentType = res.headers.get('Content-Type') || 'audio/mpeg';
    const ext = contentType.includes('wav') ? 'wav' : 'mp3';
    const buf = await res.arrayBuffer();
    if (!buf.byteLength) {
      console.warn('[tts_http] empty audio stream');
      return { uri: null, provider, errorDetail: '[tts_http] Empty audio response' };
    }

    const target = new File(Paths.cache, `sanjeevani-tts-${Date.now()}.${ext}`);
    target.write(new Uint8Array(buf));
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
