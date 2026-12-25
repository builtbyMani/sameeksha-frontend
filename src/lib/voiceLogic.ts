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
  /** False when the backend returned empty/missing `spoken_text` — check
   * this (or `spokenText`) before caching or speaking the answer. */
  hasSpokenText: boolean;
  safetyGate: string;
  requiresScreenConfirm: boolean;
  referencedBrands: string[];
  elapsedMs: number | null;
  evaluationSource: string | null;
  /** Epoch ms when this answer entered the client cache, if it was cached. */
  cachedAtMs?: number;
  /** True only for the copy presented from cache; fresh network answers are false. */
  fromCache?: boolean;
}

export interface VoiceHealth {
  reachable: boolean;
  /**
   * Backend/evaluation trust is degraded or unverified. This deliberately
   * does not turn false merely because an optional STT/TTS provider is
   * absent: chips and phone-voice fallback can still use a reachable
   * evaluation backend. Provider availability is reported separately below.
   */
  degraded: boolean;
  status: string | null;
  /** Null until the first health check for the current backend completes. */
  checkedAtMs: number | null;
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

export interface VoiceExampleChip {
  id: 'why-flagged' | 'labs' | 'what-changed';
  label: string;
  transcript: string;
}

/**
 * Extra tappable examples beyond the 3 locked/prefetched chips above, so
 * the bar does not imply only three questions exist. These are example
 * phrasings sent through the same deterministic voice-query endpoint —
 * the backend guard answers honestly for anything out of scope; the
 * frontend claims no capability beyond that endpoint.
 */
export const VOICE_EXAMPLE_CHIPS: Record<VoiceLanguage, VoiceExampleChip[]> = {
  'en-IN': [
    {
      id: 'why-flagged',
      label: 'Why is this medicine flagged?',
      transcript: 'Why is this medicine flagged?',
    },
    {
      id: 'labs',
      label: 'What do my lab results mean for my medicines?',
      transcript: 'What do my lab results mean for my medicines?',
    },
    {
      id: 'what-changed',
      label: 'What changed in my medicines?',
      transcript: 'What changed in my medicines?',
    },
  ],
  'te-IN': [
    {
      id: 'why-flagged',
      label: 'ఈ మందు ఎందుకు హెచ్చరిక చూపిస్తోంది?',
      transcript: 'ఈ మందు ఎందుకు హెచ్చరిక చూపిస్తోంది?',
    },
    {
      id: 'labs',
      label: 'నా ల్యాబ్ ఫలితాలు మందులకు ఏమి అర్థం?',
      transcript: 'నా ల్యాబ్ ఫలితాలు మందులకు ఏమి అర్థం?',
    },
    {
      id: 'what-changed',
      label: 'నా మందుల్లో ఏమి మారింది?',
      transcript: 'నా మందుల్లో ఏమి మారింది?',
    },
  ],
};

/**
 * Rotating "ask anything" hint examples shown under the chips. Example
 * phrasings only (interactions, labs, why-flagged, what-changed,
 * discharge summary) — same backend guard applies as for the chips.
 */
export const VOICE_ROTATING_EXAMPLES: Record<VoiceLanguage, string[]> = {
  'en-IN': [
    'Are there interactions between my medicines?',
    'Why is this medicine flagged?',
    'What do my lab results mean for my medicines?',
    'What changed in my medicines?',
    'Summarise my discharge medicines.',
  ],
  'te-IN': [
    'నా మందుల మధ్య పరస్పర చర్యలు ఉన్నాయా?',
    'ఈ మందు ఎందుకు హెచ్చరిక చూపిస్తోంది?',
    'నా ల్యాబ్ ఫలితాలు మందులకు ఏమి అర్థం?',
    'నా మందుల్లో ఏమి మారింది?',
    'నా డిశ్చార్జ్ మందులను సంగ్రహించండి.',
  ],
};

/** Rotating example for a tick counter; wraps and tolerates any integer. */
export function getRotatingVoiceExample(
  language: VoiceLanguage,
  tick: number
): string {
  const examples = VOICE_ROTATING_EXAMPLES[language];
  const idx =
    ((Math.trunc(tick) % examples.length) + examples.length) % examples.length;
  return examples[idx];
}

export const VOICE_CACHE_CAP = 24;
// A prefetched safety answer is only reusable briefly. After this window the
// next tap must ask the backend again instead of replaying a stale green gate.
export const VOICE_CACHE_TTL_MS = 60_000;
// Server TTS gets ~4.5s before the phone-voice fallback wins the race;
// 2.8s was cutting off healthy Sarvam responses on hall Wi-Fi.
export const VOICE_TTS_RACE_MS = 4500;
export const VOICE_STT_TIMEOUT_MS = 6500;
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

/** Parse a backend/user language tag; `null` when it is not a known voice language. */
export function parseVoiceLanguage(value: unknown): VoiceLanguage | null {
  if (typeof value !== 'string') return null;
  const low = value.trim().toLowerCase();
  if (low === 'te' || low.startsWith('te-') || low.startsWith('te_')) return 'te-IN';
  if (low === 'en' || low.startsWith('en-') || low.startsWith('en_')) return 'en-IN';
  return null;
}

/** True when a normalized voice answer actually carries speakable text. */
export function hasUsableSpokenText(
  response: Pick<VoiceQueryResponse, 'spokenText' | 'hasSpokenText'> | null | undefined
): boolean {
  return Boolean(response && response.hasSpokenText && response.spokenText.trim());
}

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

  const regimenBrands = Array.from(
    new Set(
      params.regimenBrands
        .map((brand) => brand.trim().slice(0, 80))
        .filter(Boolean)
    )
  ).slice(0, 24);
  const lastScanBrand = params.lastScan?.brand.trim().slice(0, 80) ?? '';

  const payload: Record<string, unknown> = {
    transcript: params.transcript.trim().slice(0, 500),
    language: parseVoiceLanguage(params.language) ?? params.language,
    regimen: regimenBrands.map((brand) => ({ brand })),
    last_scan:
      params.lastScan && lastScanBrand
        ? {
            brand: lastScanBrand,
            status: params.lastScan.status,
            confirmed: params.lastScan.confirmed === true,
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
  const labKey = [params.labs.egfr, params.labs.potassium, params.labs.inr]
    .map((v) => (typeof v === 'number' && Number.isFinite(v) ? String(v) : ''))
    .join('|');
  return JSON.stringify([
    params.language,
    params.regimenBrands.map((b) => b.trim()).filter(Boolean),
    scanKey,
    labKey,
    params.transcript.trim(),
  ]);
}

/** True only while a cached answer is inside its short reuse window. */
export function isFreshVoiceCacheEntry(
  entry: Pick<VoiceQueryResponse, 'cachedAtMs'> | null | undefined,
  nowMs: number = Date.now()
): boolean {
  const cachedAtMs = entry?.cachedAtMs;
  if (typeof cachedAtMs !== 'number' || !Number.isFinite(cachedAtMs)) return false;
  const ageMs = nowMs - cachedAtMs;
  return ageMs >= 0 && ageMs <= VOICE_CACHE_TTL_MS;
}

export function setVoiceCacheEntry(
  cache: Map<string, VoiceQueryResponse>,
  key: string,
  value: VoiceQueryResponse,
  cap: number = VOICE_CACHE_CAP
): void {
  // Empty spoken_text is an error result, never a cacheable answer; storing
  // it would poison the chip until TTL expiry.
  if (!hasUsableSpokenText(value)) {
    cache.delete(key);
    return;
  }
  const nowMs = Date.now();
  // Prune expired/blank entries whenever a new answer is stored, so stale
  // green gates cannot linger just because the cache never reached its cap.
  for (const [entryKey, entry] of cache) {
    if (!isFreshVoiceCacheEntry(entry, nowMs) || !hasUsableSpokenText(entry)) {
      cache.delete(entryKey);
    }
  }
  const cachedAtMs =
    typeof value.cachedAtMs === 'number' &&
    Number.isFinite(value.cachedAtMs) &&
    value.cachedAtMs <= nowMs
      ? value.cachedAtMs
      : nowMs;
  if (cache.has(key)) cache.delete(key);
  cache.set(key, { ...value, cachedAtMs, fromCache: false });
  while (cache.size > cap) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

/**
 * Return a presentation copy stamped as cached, or null (evicting the entry)
 * when it is missing, unstamped, from the future, or older than the TTL.
 */
export function getFreshVoiceCacheEntry(
  cache: Map<string, VoiceQueryResponse>,
  key: string,
  nowMs: number = Date.now()
): VoiceQueryResponse | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (!isFreshVoiceCacheEntry(entry, nowMs) || !hasUsableSpokenText(entry)) {
    cache.delete(key);
    return null;
  }
  // LRU refresh: a hit moves the entry to the newest end so eviction
  // drops genuinely stale entries first (TTL still bounds reuse).
  cache.delete(key);
  cache.set(key, entry);
  return { ...entry, fromCache: true };
}

export function normalizeVoiceQueryResponse(
  raw: unknown,
  fallbackLanguage: VoiceLanguage
): VoiceQueryResponse {
  const d = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  // Trust a known backend language in BOTH directions (an `en-IN` answer to a
  // Telugu-mode request must not be spoken with Telugu voice settings);
  // only unknown/missing values fall back to the requested language.
  const lang: VoiceLanguage = parseVoiceLanguage(d.language) ?? fallbackLanguage;
  // Display backend spoken_text verbatim (only scrub internal legacy acronym).
  const spokenText = scrubLadip(
    typeof d.spoken_text === 'string' ? d.spoken_text : ''
  ).trim();
  const safetyGate =
    typeof d.safety_gate === 'string' && d.safety_gate.trim()
      ? d.safety_gate.trim()
      : 'UNASSESSED';
  return {
    intent:
      typeof d.intent === 'string' && d.intent.trim()
        ? d.intent.trim()
        : 'OUT_OF_SCOPE_GUARD',
    language: lang,
    spokenText,
    hasSpokenText: spokenText.length > 0,
    // Unknown/missing gate stays UNASSESSED — never implied safe/in-scope.
    safetyGate,
    requiresScreenConfirm: d.requires_screen_confirm === true,
    referencedBrands: Array.isArray(d.referenced_brands)
      ? d.referenced_brands
          .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
          .map((x) => scrubLadip(x.trim()))
      : [],
    elapsedMs:
      typeof d.elapsed_ms === 'number' && Number.isFinite(d.elapsed_ms)
        ? d.elapsed_ms
        : null,
    evaluationSource:
      typeof d.evaluation_source === 'string' && d.evaluation_source.trim()
        ? d.evaluation_source.trim()
        : null,
    fromCache: false,
  };
}

export function normalizeVoiceHealth(
  raw: unknown,
  nowMs: number = Date.now()
): VoiceHealth {
  if (!raw || typeof raw !== 'object') {
    return {
      reachable: false,
      degraded: true,
      status: null,
      checkedAtMs: nowMs,
      sttProvider: null,
      ttsProvider: null,
      sttAvailable: false,
      ttsAvailable: false,
    };
  }
  const d = raw as Record<string, unknown>;
  const status =
    typeof d.status === 'string' && d.status.trim()
      ? d.status.trim().toLowerCase()
      : null;
  const healthyStatus =
    status === 'ok' || status === 'healthy' || status === 'ready' || status === 'up';
  const offlineStatus =
    status === 'offline' ||
    status === 'down' ||
    status === 'unreachable' ||
    status === 'unavailable';
  const stt = typeof d.stt === 'string' && d.stt.trim() ? d.stt.trim() : null;
  const tts = typeof d.tts === 'string' && d.tts.trim() ? d.tts.trim() : null;
  const available = (flag: unknown, provider: string | null): boolean =>
    typeof flag === 'boolean' ? flag : provider != null;
  return {
    reachable: !offlineStatus,
    // Missing/unknown/degraded status is not proof the evaluation backend is
    // healthy, so it must not support a cached or green safety gate.
    degraded: !healthyStatus,
    status,
    checkedAtMs: nowMs,
    sttProvider: stt,
    ttsProvider: tts,
    sttAvailable: available(d.stt_available, stt),
    ttsAvailable: available(d.tts_available, tts),
  };
}

/**
 * True only after a completed check found the backend degraded/offline.
 * An unchecked initial state is unknown, not evidence of degradation; a
 * fresh server-recomputed answer may still be shown while health loads.
 */
export function isVoiceHealthDegraded(
  health: VoiceHealth | null | undefined
): boolean {
  return Boolean(
    health &&
      health.checkedAtMs != null &&
      (health.degraded || !health.reachable)
  );
}

export function formatVoiceProvider(provider: string | null | undefined): string {
  const low = (provider || '').trim().toLowerCase();
  if (low.includes('sarvam')) return 'Sarvam Voice';
  if (low.includes('groq')) return 'Groq STT';
  if (
    low.includes('phone') ||
    low.includes('local') ||
    low.includes('device') ||
    low.includes('expo') ||
    low.includes('browser')
  ) {
    return 'Phone Voice';
  }
  // Unknown/missing provider must not be dressed up as the phone fallback —
  // that hid server TTS/STT failures behind a "Phone Voice" badge.
  return 'Unknown Voice';
}

export type VoiceGateTone = 'urgent' | 'major' | 'caution' | 'topical' | 'safe' | 'neutral';

export interface VoiceGatePresentationOptions {
  evaluationSource?: string | null;
  health?: VoiceHealth | null;
  fromCache?: boolean;
  cachedAtMs?: number;
  nowMs?: number;
}

/**
 * Only the backend's server-recomputed evaluation may support a green
 * NO_MAJOR_FLAGGED gate. Missing, degraded, offline, cached/client, or any
 * other unknown source is untrusted for that purpose.
 */
export function isTrustedVoiceEvaluationSource(
  evaluationSource: string | null | undefined
): boolean {
  const normalized = (evaluationSource || '')
    .trim()
    .toLowerCase()
    .replace(/[-\s]+/g, '_');
  return normalized === 'server_recomputed';
}

export function getVoiceGatePresentation(
  safetyGate: string,
  language: VoiceLanguage,
  options?: VoiceGatePresentationOptions
): { tone: VoiceGateTone; label: string } {
  const isTe = language === 'te-IN';
  switch (safetyGate) {
    case 'EMERGENCY_GUARD':
      return { tone: 'urgent', label: isTe ? 'అత్యవసరం' : 'Seek urgent care' };
    case 'MAJOR_CONFLICT':
      return { tone: 'major', label: isTe ? 'అధిక ప్రమాద హెచ్చరిక' : 'Dangerous — ask doctor first' };
    case 'MODERATE_CAUTION':
      return { tone: 'caution', label: isTe ? 'జాగ్రత్త' : 'Check with doctor' };
    case 'UNASSESSED':
      return { tone: 'caution', label: isTe ? 'తనిఖీ కాలేదు' : 'Could not check — ask pharmacist' };
    case 'VERIFY_REQUIRED':
      return { tone: 'caution', label: isTe ? 'ముందు నిర్ధారించండి' : 'Confirm strip first' };
    case 'TOPICAL_NOT_SYSTEMIC':
      return { tone: 'topical', label: isTe ? 'పైకి రాసుకునే జెల్' : 'Applied on skin' };
    case 'NO_MAJOR_FLAGGED': {
      const cacheIsFresh =
        !options?.fromCache ||
        isFreshVoiceCacheEntry(
          { cachedAtMs: options.cachedAtMs },
          options.nowMs ?? Date.now()
        );
      const trusted =
        isTrustedVoiceEvaluationSource(options?.evaluationSource) &&
        !isVoiceHealthDegraded(options?.health) &&
        cacheIsFresh;
      // The spoken_text/TTS flow is unchanged; only the visual assurance is
      // downgraded when provenance, backend health, or cache age is untrusted.
      return trusted
        ? { tone: 'safe', label: isTe ? 'పెద్ద హెచ్చరిక లేదు' : 'No problem found in checked pairs' }
        : { tone: 'caution', label: isTe ? 'తనిఖీ కాలేదు' : 'Could not verify' };
    }
    case 'NO_SCAN':
      return { tone: 'neutral', label: isTe ? 'ముందు స్కాన్ చేయండి' : 'Scan a strip first' };
    case 'STOP_CHANGE_GUARD':
    case 'PREGNANCY_GUARD':
    case 'CHILD_GUARD':
    case 'SYMPTOM_GUARD':
      return { tone: 'caution', label: isTe ? 'డాక్టర్‌ను అడగండి' : 'Ask your doctor' };
    default:
      // Unknown gate == UNASSESSED: caution, never neutral/safe-looking.
      return { tone: 'caution', label: isTe ? 'తనిఖీ కాలేదు' : 'Could not check — ask pharmacist' };
  }
}
