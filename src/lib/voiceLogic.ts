import { scrubLadip } from './scrub';

export type VoiceLanguage = 'en-IN' | 'te-IN';

export interface VoiceLastScan {
  brand: string;
  status: 'CONFIRMED' | 'REQUIRES_CONFIRMATION' | 'TOPICAL_NOT_SYSTEMIC';
  confirmed: boolean;
  tier?: string;
}

export interface VoiceLabs {
  egfr: number;
  potassium: number;
  inr?: number;
}

export interface VoiceQueryResponse {
  intent: string;
  language: VoiceLanguage;
  spokenText: string;
  safetyGate: string;
  requiresScreenConfirm: boolean;
  referencedBrands: string[];
  elapsedMs: number | null;
  evaluationSource: string | null;
}

export interface VoiceHealth {
  reachable: boolean;
  sttProvider: string | null;
  ttsProvider: string | null;
  sttAvailable: boolean;
  ttsAvailable: boolean;
}

export interface VoiceChip {
  id: 'meds' | 'schedule' | 'safety';
  label: string;
  transcript: string;
}

// Locked verbatim to sameeksha/src/api_voice.py (_CHIP_QUESTIONS).
export const VOICE_CHIPS: Record<VoiceLanguage, VoiceChip[]> = {
  'en-IN': [
    {
      id: 'meds',
      label: 'What are my current medicines?',
      transcript: 'What are my current medicines?',
    },
    {
      id: 'schedule',
      label: 'When and how long should I take them?',
      transcript: 'When and how long should I take them?',
    },
    {
      id: 'safety',
      label: 'Is this scanned medicine safe for me?',
      transcript: 'Is this scanned medicine safe for me?',
    },
  ],
  'te-IN': [
    {
      id: 'meds',
      label: 'నా ప్రస్తుత మందులు ఏమిటి?',
      transcript: 'నా ప్రస్తుత మందులు ఏమిటి?',
    },
    {
      id: 'schedule',
      label: 'ఎప్పుడు ఎన్ని రోజులు వాడాలి?',
      transcript: 'ఎప్పుడు ఎన్ని రోజులు వాడాలి?',
    },
    {
      id: 'safety',
      label: 'ఈ మందు వాడవచ్చా, ప్రమాదమా?',
      transcript: 'ఈ మందు వాడవచ్చా, ప్రమాదమా?',
    },
  ],
};

export const VOICE_CACHE_CAP = 24;
export const VOICE_TTS_RACE_MS = 6000;
export const VOICE_STT_TIMEOUT_MS = 10000;
export const VOICE_QUERY_TIMEOUT_MS = 8000;
export const VOICE_MAX_AUDIO_BYTES = 2 * 1024 * 1024;
export const VOICE_MAX_RECORD_MS = 25_000;

export type VoiceFailureStage =
  | 'mic_permission'
  | 'record_start'
  | 'record_stop'
  | 'stt_http'
  | 'query_http'
  | 'tts_http'
  | 'playback';

/**
 * Build PHI-free request body for POST /api/v1/demo/voice-query.
 * Never includes patient name, age, ward, or IDs.
 */
export function buildVoiceQueryPayload(params: {
  transcript: string;
  language: VoiceLanguage;
  regimenBrands: string[];
  lastScan: VoiceLastScan | null;
  labs: VoiceLabs;
}): Record<string, unknown> {
  const safeLabs: Record<string, number> = {};
  if (Number.isFinite(params.labs.egfr)) safeLabs.egfr = params.labs.egfr;
  if (Number.isFinite(params.labs.potassium)) safeLabs.potassium = params.labs.potassium;
  if (params.labs.inr != null && Number.isFinite(params.labs.inr)) safeLabs.inr = params.labs.inr;

  const payload: Record<string, unknown> = {
    transcript: params.transcript.trim().slice(0, 500),
    language: params.language,
    regimen: params.regimenBrands.filter(Boolean).map((brand) => ({ brand })),
    last_scan: params.lastScan
      ? {
          brand: params.lastScan.brand,
          status: params.lastScan.status,
          confirmed: params.lastScan.confirmed,
          ...(params.lastScan.tier ? { tier: params.lastScan.tier } : {}),
        }
      : null,
    labs: safeLabs,
  };
  return payload;
}

export function buildVoiceCacheKey(params: {
  transcript: string;
  language: VoiceLanguage;
  regimenBrands: string[];
  lastScan: VoiceLastScan | null;
  labs: VoiceLabs;
}): string {
  const scanKey = params.lastScan
    ? `${params.lastScan.brand}:${params.lastScan.status}:${params.lastScan.confirmed ? 1 : 0}`
    : 'none';
  return [
    params.language,
    params.regimenBrands.join(','),
    scanKey,
    `${params.labs.egfr}|${params.labs.potassium}|${params.labs.inr ?? ''}`,
    params.transcript.trim(),
  ].join('::');
}

export function getVoiceCacheEntry(
  cache: Map<string, VoiceQueryResponse>,
  key: string
): VoiceQueryResponse | undefined {
  const value = cache.get(key);
  if (value === undefined) return undefined;
  // Refresh LRU recency on hit
  cache.delete(key);
  cache.set(key, value);
  return value;
}

export function setVoiceCacheEntry(
  cache: Map<string, VoiceQueryResponse>,
  key: string,
  value: VoiceQueryResponse,
  cap: number = VOICE_CACHE_CAP
): void {
  if (cache.has(key)) cache.delete(key);
  cache.set(key, value);
  while (cache.size > cap) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

export function normalizeVoiceQueryResponse(
  raw: unknown,
  fallbackLanguage: VoiceLanguage
): VoiceQueryResponse {
  const d = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const lang: VoiceLanguage =
    typeof d.language === 'string' && d.language.toLowerCase().startsWith('te')
      ? 'te-IN'
      : fallbackLanguage;
  return {
    intent: String(d.intent ?? 'OUT_OF_SCOPE_GUARD'),
    language: lang,
    // Display backend spoken_text verbatim (only scrub internal legacy acronym).
    spokenText: scrubLadip(typeof d.spoken_text === 'string' ? d.spoken_text : ''),
    safetyGate: String(d.safety_gate ?? 'OUT_OF_SCOPE'),
    requiresScreenConfirm: Boolean(d.requires_screen_confirm),
    referencedBrands: Array.isArray(d.referenced_brands)
      ? d.referenced_brands.filter((x): x is string => typeof x === 'string').map(scrubLadip)
      : [],
    elapsedMs: typeof d.elapsed_ms === 'number' ? d.elapsed_ms : null,
    evaluationSource: typeof d.evaluation_source === 'string' ? d.evaluation_source : null,
  };
}

export function normalizeVoiceHealth(raw: unknown): VoiceHealth {
  if (!raw || typeof raw !== 'object') {
    return {
      reachable: false,
      sttProvider: null,
      ttsProvider: null,
      sttAvailable: false,
      ttsAvailable: false,
    };
  }
  const d = raw as Record<string, unknown>;
  const stt = typeof d.stt === 'string' && d.stt ? d.stt : null;
  const tts = typeof d.tts === 'string' && d.tts ? d.tts : null;
  return {
    reachable: true,
    sttProvider: stt,
    ttsProvider: tts,
    sttAvailable: Boolean(d.stt_available ?? stt),
    ttsAvailable: Boolean(d.tts_available ?? tts),
  };
}

export function formatVoiceProvider(provider: string | null | undefined): string {
  const low = (provider || '').toLowerCase();
  if (low.includes('sarvam')) return 'Sarvam Voice';
  if (low.includes('groq')) return 'Groq STT';
  return 'Phone Voice';
}

export type VoiceGateTone = 'urgent' | 'major' | 'caution' | 'topical' | 'safe' | 'neutral';

export function getVoiceGatePresentation(
  safetyGate: string,
  language: VoiceLanguage
): { tone: VoiceGateTone; label: string } {
  const isTe = language === 'te-IN';
  switch (safetyGate) {
    case 'EMERGENCY_GUARD':
      return { tone: 'urgent', label: isTe ? 'అత్యవసరం' : 'Seek urgent care' };
    case 'MAJOR_CONFLICT':
      return { tone: 'major', label: isTe ? 'అధిక ప్రమాద హెచ్చరిక' : 'Important warning' };
    case 'MODERATE_CAUTION':
      return { tone: 'caution', label: isTe ? 'జాగ్రత్త' : 'Check with doctor' };
    case 'UNASSESSED':
      return { tone: 'caution', label: isTe ? 'తనిఖీ కాలేదు' : 'Could not verify' };
    case 'VERIFY_REQUIRED':
      return { tone: 'caution', label: isTe ? 'ముందు నిర్ధారించండి' : 'Confirm strip first' };
    case 'TOPICAL_NOT_SYSTEMIC':
      return { tone: 'topical', label: isTe ? 'పైకి రాసుకునే జెల్' : 'Applied on skin' };
    case 'NO_MAJOR_FLAGGED':
      return { tone: 'safe', label: isTe ? 'పెద్ద హెచ్చరిక లేదు' : 'No major conflict' };
    case 'NO_SCAN':
      return { tone: 'neutral', label: isTe ? 'ముందు స్కాన్ చేయండి' : 'Scan a strip first' };
    case 'STOP_CHANGE_GUARD':
    case 'PREGNANCY_GUARD':
    case 'CHILD_GUARD':
    case 'SYMPTOM_GUARD':
      return { tone: 'caution', label: isTe ? 'డాక్టర్‌ను అడగండి' : 'Ask your doctor' };
    default:
      return { tone: 'neutral', label: isTe ? 'సమాచారం' : 'Guidance' };
  }
}
