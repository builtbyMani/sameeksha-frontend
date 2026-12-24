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

const TTS_TIMEOUT_MS = 2800;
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
    if (!res.ok) return normalizeVoiceHealth(null);
    const data = await res.json();
    return normalizeVoiceHealth(data);
  } catch {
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
): Promise<VoiceQueryResponse | null> {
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
    if (!res.ok) return null;
    const body = await res.json();
    return normalizeVoiceQueryResponse(body, params.language);
  } catch {
    return null;
  }
}

export interface SttResult {
  transcript: string | null;
  provider: string | null;
  unavailableReason: 'no_provider' | 'too_large' | 'network' | 'timeout' | null;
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
    if (res.status === 413) {
      return { transcript: null, provider: null, unavailableReason: 'too_large' };
    }
    if (res.status === 503 || !res.ok) {
      return { transcript: null, provider: null, unavailableReason: 'no_provider' };
    }
    const body = (await res.json()) as { transcript?: string; provider?: string };
    const text = typeof body.transcript === 'string' ? body.transcript.trim() : '';
    const provider = res.headers.get('X-Voice-Provider') || body.provider || null;
    if (!text) {
      return { transcript: null, provider, unavailableReason: 'no_provider' };
    }
    return { transcript: text, provider, unavailableReason: null };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      transcript: null,
      provider: null,
      unavailableReason: isAbort ? 'timeout' : 'network',
    };
  }
}

export interface TtsResult {
  uri: string;
  provider: string | null;
}

export async function synthesizeVoiceApi(
  baseUrl: string,
  params: {
    text: string;
    language: VoiceLanguage;
    signal?: AbortSignal;
  }
): Promise<TtsResult | null> {
  const trimmed = params.text.trim();
  if (!trimmed || trimmed.length > 600) return null;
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
    if (!res.ok) return null;
    const provider = res.headers.get('X-Voice-Provider');
    const contentType = res.headers.get('Content-Type') || 'audio/wav';
    const ext = contentType.includes('mpeg') || contentType.includes('mp3') ? 'mp3' : 'wav';
    const buf = await res.arrayBuffer();
    if (!buf.byteLength) return null;

    const target = new File(Paths.cache, `sanjeevani-tts-${Date.now()}.${ext}`);
    target.write(new Uint8Array(buf));
    return { uri: target.uri, provider };
  } catch {
    return null;
  }
}
