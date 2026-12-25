import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildOfflineFallbackEvaluation,
  buildSafeLabs,
  getActiveEscalationCount,
  getCareLinkAlertState,
  getDisplayCards,
  isScannerBlocked,
  normalizeCardProvenance,
  dedupeSentences,
  normalizeEvaluateResponse,
  normalizeHealth,
  parseApiError,
  validateEvaluateRequest,
} from '../src/lib/apiAdapter';
import {
  fuzzySearchSeed,
  getDidYouMean,
  isExactSearchMatch,
  lookupOverlayEntry,
} from '../src/lib/fuzzySearch';
import {
  buildPatientView,
  containsTechnicalWords,
} from '../src/lib/patientView';
import {
  buildVoiceCacheKey,
  buildVoiceQueryPayload,
  formatVoiceProvider,
  getRotatingVoiceExample,
  getVoiceGatePresentation,
  normalizeVoiceHealth,
  normalizeVoiceQueryResponse,
  setVoiceCacheEntry,
  VOICE_CACHE_CAP,
  VOICE_CHIPS,
  VOICE_EXAMPLE_CHIPS,
  VOICE_ROTATING_EXAMPLES,
  type VoiceQueryResponse,
} from '../src/lib/voiceLogic';
import { buildHomeStatusSummary } from '../src/lib/homeSummary';
import { detectPhi } from '../src/lib/phi';
import { scrubLadip, scrubLadipDeep } from '../src/lib/scrub';
import { normalizeBaseUrl, parseBaseUrl } from '../src/lib/baseUrl';
import {
  appendLocalFilePart,
  classifyHttpFailure,
  HttpRequestError,
} from '../src/lib/http';

describe('scrubLadip', () => {
  it('replaces every LADIP mention with Sanjeevani', () => {
    assert.equal(scrubLadip('LADIP Pharmacovigilance API'), 'Sanjeevani Pharmacovigilance API');
    assert.equal(scrubLadip('ladip-engine-v2.0'), 'Sanjeevani-engine-v2.0');
    assert.deepEqual(scrubLadipDeep({ msg: 'LADIP Delta-First', list: ['ladip'] }), {
      msg: 'Sanjeevani Delta-First',
      list: ['Sanjeevani'],
    });
  });
});

describe('buildSafeLabs & validateEvaluateRequest', () => {
  it('strips BP and weight_kg to match api_v2.Labs(extra="forbid")', () => {
    const safe = buildSafeLabs({
      egfr: 62,
      potassium: 4.2,
      age: 68,
      ...({ bp: '128/80', weight_kg: 72 } as Record<string, unknown>),
    });
    assert.deepEqual(safe, { egfr: 62, potassium: 4.2, age: 68 });
  });

  it('enforces baseline/combined/length caps', () => {
    assert.ok(validateEvaluateRequest({ baseline: Array(21).fill('Telma-H') }));
    assert.ok(validateEvaluateRequest({ baseline: Array(15).fill('A'), additions: Array(10).fill('B') }));
    assert.ok(validateEvaluateRequest({ drugs: ['x'.repeat(81)] }));
    assert.equal(validateEvaluateRequest({ baseline: ['Telma-H'], additions: ['Zerodol-P'] }), null);
  });
});

describe('wrong-molecule omega-leg filter', () => {
  it('filters ibuprofen legs out of aceclofenac cards and prefers singular OPENFDA_OMEGA_LEG', () => {
    const prov = normalizeCardProvenance(
      [
        {
          type: 'OPENFDA_OMEGA_LEGS',
          legs: [
            { id: 'triple_whammy_arb_leg', event_pt: 'Acute kidney injury', omega: 0.54, omega_025: 0.22, omega_signal: true },
            { id: 'telmisartan_ibuprofen_aki', event_pt: 'Acute kidney injury', omega: 1.2, omega_025: 0.8, omega_signal: true },
            { id: 'hydrochlorothiazide_ibuprofen_aki', event_pt: 'Acute kidney injury', omega: 0.9, omega_025: 0.4, omega_signal: true },
          ],
        },
      ],
      new Set(['telmisartan', 'hydrochlorothiazide', 'aceclofenac', 'paracetamol'])
    );

    assert.equal(prov.length, 1);
    const legIds = prov[0].omegaLegs?.map((l) => l.legId);
    assert.deepEqual(legIds, ['triple_whammy_arb_leg']);
  });

  it('prefers OPENFDA_OMEGA_LEG over OPENFDA_OMEGA_LEGS when both exist', () => {
    const prov = normalizeCardProvenance(
      [
        {
          type: 'OPENFDA_OMEGA_LEGS',
          legs: [{ id: 'telmisartan_ibuprofen_aki', event_pt: 'AKI', omega_signal: true }],
        },
        {
          type: 'OPENFDA_OMEGA_LEG',
          leg_id: 'triple_whammy_arb_leg',
          event_pt: 'Acute kidney injury',
          omega_signal: true,
        },
      ],
      new Set(['telmisartan', 'ibuprofen'])
    );

    assert.equal(prov.length, 1);
    assert.equal(prov[0].type, 'OPENFDA_OMEGA_LEG');
    assert.equal(prov[0].omegaLegs?.[0].legId, 'triple_whammy_arb_leg');
  });
});

describe('normalizeEvaluateResponse edge cases', () => {
  it('surfaces missing_labs_for_collapse from provenance (not unassessed[])', () => {
    const norm = normalizeEvaluateResponse({
      source: 'backend_engine',
      status: 'ACTION_REQUIRED',
      counts_are_computed: true,
      static_alert_count: 5,
      new_alert_card_count: 0,
      baseline_visible_card_count: 0,
      grouped_cards: [],
      unassessed: [],
      provenance: {
        ddinter_available: true,
        missing_labs_for_collapse: ['potassium'],
        lab_gate_reasons: ['labs missing/stale: potassium not supplied - collapse not applied'],
      },
    });
    assert.deepEqual(norm.missingLabsForCollapse, ['potassium']);
    assert.equal(norm.unassessed.length, 0);
    // Top-level ACTION_REQUIRED alone must NOT trigger crimson escalation.
    assert.equal(norm.hasActiveEscalation, false);
  });

  it('retains Sandbox Digoxin + Amiodarone card when delta_status is baseline_never_collapsed', () => {
    const norm = normalizeEvaluateResponse({
      source: 'backend_engine',
      counts_are_computed: true,
      new_alert_card_count: 0,
      baseline_visible_card_count: 1,
      grouped_cards: [
        {
          id: 'digoxin_toxicity',
          syndrome: 'digoxin_toxicity',
          title: 'Digoxin toxicity risk',
          severity: 'major',
          delta_status: 'baseline_never_collapsed',
          mechanism_and_source: 'Amiodarone raises digoxin levels.',
          safer_alternative_or_cap: 'Monitor digoxin level.',
          lab_to_order: 'Digoxin level, K+, ECG.',
          provenance: [{ type: 'DDINTER_2_0', level: 'major' }],
        },
      ],
    });
    assert.equal(norm.groupedCards.length, 1);
    assert.equal(norm.groupedCards[0].deltaStatus, 'baseline_never_collapsed');
    assert.equal(norm.hasActiveEscalation, true);
  });

  it('normalizes _fallback_evaluate shape with null static count and counts_are_computed=false', () => {
    const norm = normalizeEvaluateResponse({
      source: 'backend_fallback',
      counts_are_computed: false,
      static_alert_count: null,
      degraded: true,
      evidence_status: 'DEGRADED_DDINTER_UNAVAILABLE',
      grouped_cards: [
        {
          id: 'triple_whammy_aki',
          title: 'Triple Whammy — acute kidney injury risk',
          severity: 'major',
          mechanism: 'LADIP fallback rule text.',
          action: 'Consider avoiding NSAID.',
          lab_to_order: 'Serum creatinine',
          provenance: [{ type: 'MECHANISTIC_CLASS_RULE', detail: 'fallback' }],
        },
      ],
      provenance: { source: 'backend_fallback' },
    });
    assert.equal(norm.countsAreComputed, false);
    assert.equal(norm.staticAlertCount, null);
    assert.equal(norm.degraded, true);
    assert.equal(norm.groupedCards[0].mechanism, 'Sanjeevani fallback rule text.');
    assert.equal(norm.groupedCards[0].action, 'Consider avoiding NSAID.');
  });

  it('generates all 3 eGFR < 30 lab alerts in offline fallback', () => {
    const fb = buildOfflineFallbackEvaluation(
      ['Telma-H', 'Glycomet-GP 1', 'Atorva 20', 'Ecosprin 75'],
      [],
      { egfr: 26, potassium: 4.2, age: 68 },
      true
    );
    assert.equal(fb.countsAreComputed, false);
    assert.equal(fb.source, 'offline_demo_fallback');
    assert.equal(fb.labAlerts.length, 3);
    assert.ok(fb.labAlerts.some((a) => a.title.includes('Metformin')));
    assert.ok(fb.labAlerts.some((a) => a.title.includes('Thiazide')));
    assert.ok(fb.labAlerts.some((a) => a.title.includes('ARB/ACE')));
  });

  it('deduplicates full-engine duplication and lab_drift cards across display & counts', () => {
    const dupNorm = normalizeEvaluateResponse({
      source: 'backend_engine',
      counts_are_computed: true,
      new_alert_card_count: 3,
      salts: [
        {
          inn: 'paracetamol',
          sources: [{ brand: 'Zerodol-P', phase: 'addition', dose_mg: 325 }],
          in_baseline: false,
          in_additions: true,
        },
      ],
      grouped_cards: [
        { id: 'gi_bleed', syndrome: 'gi_bleed', severity: 'major', delta_status: 'new_delta' },
        { id: 'triple_whammy_aki', syndrome: 'triple_whammy_aki', severity: 'major', delta_status: 'new_delta' },
        { id: 'duplication:paracetamol', syndrome: 'duplication', severity: 'moderate', delta_status: 'new_delta', sub_alerts: [{ salt: 'paracetamol' }] },
      ],
      duplication_alerts: [
        { salt: 'paracetamol', level: 'moderate', syndrome: 'duplication', headline: 'hidden duplication' },
      ],
      unassessed: [
        { type: 'pair_coverage_gap', pair_count: 15, detail: 'No DDInter row' },
      ],
      provenance: { ddinter_available: true },
    });
    assert.equal(getDisplayCards(dupNorm).length, 3);
    assert.equal(getActiveEscalationCount(dupNorm), 3);
    assert.equal(dupNorm.salts[0].doseMg, 325);
    assert.equal(dupNorm.salts[0].sourceBrand, 'Zerodol-P');
    assert.equal(dupNorm.salts[0].origin, 'addition');
    assert.equal(dupNorm.unassessed[0].input, 'Pair coverage gap (15 pairs)');

    const labNorm = normalizeEvaluateResponse({
      source: 'backend_engine',
      counts_are_computed: true,
      new_alert_card_count: 1,
      grouped_cards: [
        { id: 'lab_drift:grouped', syndrome: 'lab_drift', severity: 'major', delta_status: 'lab_drift' },
      ],
      lab_alerts: [
        { level: 'major', syndrome: 'lab_drift', title: 'Metformin <30' },
        { level: 'moderate', syndrome: 'lab_drift', title: 'HCTZ <30' },
        { level: 'moderate', syndrome: 'lab_drift', title: 'ARB/ACE <30' },
      ],
      provenance: { ddinter_available: true },
    });
    assert.equal(getDisplayCards(labNorm).length, 1);
    assert.equal(getActiveEscalationCount(labNorm), 1);
  });

  it('keeps offline fallback Glycomet-GP and RAAS copy context-accurate in Sandbox', () => {
    const fb = buildOfflineFallbackEvaluation(
      ['metformin', 'lisinopril'],
      [],
      { egfr: 26, potassium: 4.2, age: 68 },
      false
    );
    const metCard = fb.labAlerts.find((a) => a.id === 'lab_drift:metformin_egfr_red');
    const raasCard = fb.labAlerts.find((a) => a.id === 'lab_drift:arb_ace_review');
    assert.ok(metCard && !metCard.mechanism.includes('Glycomet-GP'));
    assert.ok(raasCard && raasCard.mechanism.includes('lisinopril') && !raasCard.mechanism.includes('telmisartan'));
  });

  it('separates lab_drift from new_delta drug conflicts in Care Link alert state', () => {
    const baseline = ['Telma-H', 'Glycomet-GP 1', 'Atorva 20', 'Ecosprin 75'];
    const lowEgfrSafeStrip = buildOfflineFallbackEvaluation(
      baseline,
      ['Dolo-650'],
      { egfr: 26, potassium: 4.2, age: 68 },
      true
    );
    assert.equal(lowEgfrSafeStrip.hasActiveEscalation, true);
    assert.deepEqual(getCareLinkAlertState(lowEgfrSafeStrip), {
      hasNewDrugConflict: false,
      hasLabDriftAlert: true,
    });

    const lowEgfrZerodol = buildOfflineFallbackEvaluation(
      baseline,
      ['Zerodol-P'],
      { egfr: 26, potassium: 4.2, age: 68 },
      true
    );
    assert.deepEqual(getCareLinkAlertState(lowEgfrZerodol), {
      hasNewDrugConflict: true,
      hasLabDriftAlert: true,
    });

    const baselineDupOnly = normalizeEvaluateResponse({
      source: 'backend_engine',
      counts_are_computed: true,
      duplication_alerts: [{ salt: 'metformin', level: 'moderate', syndrome: 'duplication', is_delta: false }],
    });
    assert.deepEqual(getCareLinkAlertState(baselineDupOnly), {
      hasNewDrugConflict: false,
      hasLabDriftAlert: false,
    });

    const deltaDup = normalizeEvaluateResponse({
      source: 'backend_engine',
      counts_are_computed: true,
      grouped_cards: [{ id: 'duplication:paracetamol', syndrome: 'duplication', severity: 'moderate', delta_status: 'baseline_visible' }],
      duplication_alerts: [{ salt: 'paracetamol', level: 'moderate', syndrome: 'duplication', is_delta: true }],
    });
    assert.deepEqual(getCareLinkAlertState(deltaDup), {
      hasNewDrugConflict: true,
      hasLabDriftAlert: false,
    });

    // Offline fallback matches evaluate.py: baseline-only duplication is not a new_delta conflict.
    const baselineOnlyParaDup = buildOfflineFallbackEvaluation(
      ['Dolo-650', 'paracetamol'],
      ['Atorva 20'],
      { egfr: 62, potassium: 4.2, age: 68 },
      true
    );
    const paraDupCard = baselineOnlyParaDup.duplicationAlerts.find(
      (d) => d.id === 'duplication:paracetamol'
    );
    assert.ok(paraDupCard);
    assert.equal(paraDupCard.isDelta, false);
    assert.equal(paraDupCard.deltaStatus, 'baseline_visible');
    assert.deepEqual(getCareLinkAlertState(baselineOnlyParaDup), {
      hasNewDrugConflict: false,
      hasLabDriftAlert: false,
    });

    // Offline fallback baseline-only multiple NSAIDs is also not a new_delta conflict.
    const baselineOnlyNsaidDup = buildOfflineFallbackEvaluation(
      ['Combiflam', 'Zerodol-P'],
      ['Atorva 20'],
      { egfr: 62, potassium: 4.2, age: 68 },
      true
    );
    const nsaidDupCard = baselineOnlyNsaidDup.duplicationAlerts.find(
      (d) => d.id === 'duplication:multiple_nsaids'
    );
    assert.ok(nsaidDupCard);
    assert.equal(nsaidDupCard.isDelta, false);
    assert.equal(nsaidDupCard.deltaStatus, 'baseline_visible');
    assert.deepEqual(getCareLinkAlertState(baselineOnlyNsaidDup), {
      hasNewDrugConflict: false,
      hasLabDriftAlert: false,
    });

    // Live evaluate.py shape for multiple oral NSAIDs (salt: null, is_delta: true).
    const multiNsaidDelta = normalizeEvaluateResponse({
      source: 'backend_engine',
      counts_are_computed: true,
      duplication_alerts: [
        {
          salt: null,
          level: 'major',
          syndrome: 'duplication',
          headline: 'multiple oral NSAIDs - duplicate class therapy',
          is_delta: true,
        },
      ],
    });
    assert.deepEqual(getCareLinkAlertState(multiNsaidDelta), {
      hasNewDrugConflict: true,
      hasLabDriftAlert: false,
    });

    // Live evaluate.py potassium lab alert at normal eGFR stays lab_drift only.
    const potassiumLabOnly = normalizeEvaluateResponse({
      source: 'backend_engine',
      counts_are_computed: true,
      grouped_cards: [
        { id: 'lab_drift:grouped', syndrome: 'lab_drift', severity: 'moderate', delta_status: 'lab_drift' },
      ],
      lab_alerts: [
        { level: 'moderate', syndrome: 'lab_drift', title: 'Potassium above 5.0 on RAAS-active therapy' },
      ],
    });
    assert.deepEqual(getCareLinkAlertState(potassiumLabOnly), {
      hasNewDrugConflict: false,
      hasLabDriftAlert: true,
    });
  });
});

describe('parseApiError & normalizeHealth', () => {
  it('handles api_ocr, 413, and 422 validation arrays defensively', () => {
    assert.equal(
      parseApiError(413, { detail: 'request body too large' }).message,
      'request body too large'
    );
    assert.equal(
      parseApiError(422, {
        detail: [{ loc: ['body', 'labs', 'bp'], msg: 'Extra inputs are not permitted' }],
      }).message,
      'labs.bp: Extra inputs are not permitted'
    );
    assert.equal(parseApiError(503, { status: 'OCR_UNAVAILABLE', detail: 'LADIP OCR down' }).message, 'Sanjeevani OCR down');
  });

  it('handles warmup_status=disabled and missing ddinter honestly', () => {
    const h = normalizeHealth(
      { status: 'degraded', components: { ddinter: { loaded: false, unique_pairs: null } } },
      { status: 'degraded', warmup_status: 'disabled', lexicon_loaded: false }
    );
    assert.equal(h.status, 'degraded');
    assert.equal(h.ddinterLoaded, false);
    assert.equal(h.warmupStatus, 'disabled');
    assert.equal(h.ocrStatus, 'disabled');
    // Advisory gate: degraded/warming/offline/unknown never block capture.
    assert.equal(isScannerBlocked(h), false);
    const ready = normalizeHealth(
      { status: 'healthy', components: { ddinter: { loaded: true } } },
      { status: 'ready', ocr_available: true, warmed: true, lexicon_loaded: true, lexicon_count: 253973 }
    );
    assert.equal(ready.ocrStatus, 'ready');
    assert.equal(ready.ocrAvailable, true);
    assert.equal(isScannerBlocked(ready), false);
    const blockedStatus = normalizeHealth(null, { status: 'unavailable', ocr_available: true });
    assert.equal(isScannerBlocked(blockedStatus), true);
    const blockedOcr = normalizeHealth(null, { status: 'ready', ocr_available: false });
    assert.equal(isScannerBlocked(blockedOcr), true);
  });
});

describe('PHI guard & local fuzzy search', () => {
  it('blocks phone numbers, Aadhaar, ABHA, and honorific names', () => {
    assert.equal(detectPhi('9876543210').hasPhi, true);
    assert.equal(detectPhi('1234 5678 9012').hasPhi, true);
    assert.equal(detectPhi('user123@abdm').hasPhi, true);
    assert.equal(detectPhi('Mr. Rajesh Sharma').hasPhi, true);
    assert.equal(detectPhi(['Digoxin', 'Amiodarone']).hasPhi, false);
  });

  it('searches extracted sameeksha seed and identifies Volini Gel as topical', () => {
    const hits = fuzzySearchSeed('zerodl-p');
    assert.ok(hits.some((h) => h.name === 'Zerodol-P'));
    const ayush = fuzzySearchSeed('ashwagandha');
    assert.ok(ayush.some((h) => h.kind === 'ayush'));
    const volini = lookupOverlayEntry('Volini Gel');
    assert.ok(volini);
    assert.equal(volini?.systemic, false);
    assert.equal(volini?.verifyAlways, true);
  });
});

describe('voice contract helpers', () => {
  it('builds PHI-free voice-query payloads with brand-only regimen and real last_scan', () => {
    const payload = buildVoiceQueryPayload({
      transcript: 'Is this scanned medicine safe for me?',
      language: 'en-IN',
      regimenBrands: ['Telma-H', 'Glycomet-GP 1', 'Atorva 20', 'Ecosprin 75'],
      lastScan: null,
      labs: { egfr: 62, potassium: 4.2 },
    });
    assert.equal('name' in payload, false);
    assert.equal('age' in payload, false);
    assert.equal('ward' in payload, false);
    assert.equal('id' in payload, false);
    assert.equal(payload.last_scan, null);
    assert.deepEqual(payload.regimen, [
      { brand: 'Telma-H' },
      { brand: 'Glycomet-GP 1' },
      { brand: 'Atorva 20' },
      { brand: 'Ecosprin 75' },
    ]);
  });

  it('locks exact EN and TE chip transcripts to backend api_voice.py', () => {
    assert.deepEqual(
      VOICE_CHIPS['en-IN'].map((c) => c.transcript),
      [
        'What are my current medicines?',
        'When and how long should I take them?',
        'Is this scanned medicine safe for me?',
      ]
    );
    assert.deepEqual(
      VOICE_CHIPS['te-IN'].map((c) => c.transcript),
      [
        'నా ప్రస్తుత మందులు ఏమిటి?',
        'ఎప్పుడు ఎన్ని రోజులు వాడాలి?',
        'ఈ మందు వాడవచ్చా, ప్రమాదమా?',
      ]
    );
  });

  it('caps voice prefetch cache at 24 entries and formats honest provider badges', () => {
    const cache = new Map<string, VoiceQueryResponse>();
    for (let i = 0; i < 30; i += 1) {
      const key = buildVoiceCacheKey({
        transcript: `q-${i}`,
        language: 'en-IN',
        regimenBrands: ['Telma-H'],
        lastScan: null,
        labs: { egfr: 62, potassium: 4.2 },
      });
      setVoiceCacheEntry(
        cache,
        key,
        normalizeVoiceQueryResponse(
          {
            intent: 'LIST_CURRENT_MEDS',
            language: 'en-IN',
            spoken_text: `LADIP answer ${i}`,
            safety_gate: 'NO_MAJOR_FLAGGED',
          },
          'en-IN'
        )
      );
    }
    assert.equal(cache.size, VOICE_CACHE_CAP);
    const firstKey = buildVoiceCacheKey({
      transcript: 'q-0',
      language: 'en-IN',
      regimenBrands: ['Telma-H'],
      lastScan: null,
      labs: { egfr: 62, potassium: 4.2 },
    });
    assert.equal(cache.has(firstKey), false);
    const last = Array.from(cache.values())[cache.size - 1];
    assert.equal(last.spokenText, 'Sanjeevani answer 29');

    assert.equal(formatVoiceProvider('sarvam:saaras:v4'), 'Sarvam Voice');
    assert.equal(formatVoiceProvider('groq:whisper-large-v3-turbo'), 'Groq STT');
    assert.equal(formatVoiceProvider(null), 'Unknown Voice');
    assert.equal(formatVoiceProvider('phone-local'), 'Phone Voice');
    assert.equal(getVoiceGatePresentation('EMERGENCY_GUARD', 'en-IN').tone, 'urgent');
    assert.equal(getVoiceGatePresentation('TOPICAL_NOT_SYSTEMIC', 'te-IN').tone, 'topical');
    assert.equal(normalizeVoiceHealth({ status: 'ok', stt: null, tts: null }).ttsAvailable, false);
  });
});

describe('base URL normalization', () => {
  it('strips pasted /api/v1 suffixes and adds http scheme for LAN hosts', () => {
    assert.equal(
      normalizeBaseUrl('http://10.10.71.23:8000/api/v1'),
      'http://10.10.71.23:8000'
    );
    assert.equal(normalizeBaseUrl('10.10.71.23:8000/api/'), 'http://10.10.71.23:8000');
    assert.equal(
      normalizeBaseUrl('https://example.test/prefix/api/v1/'),
      'https://example.test/prefix'
    );
  });

  it('rejects garbage and drops embedded credentials', () => {
    assert.equal(parseBaseUrl('javascript:alert(1)'), null);
    assert.equal(parseBaseUrl('http://999.1.1.1:8000'), null);
    assert.equal(
      normalizeBaseUrl('http://user:pass@192.168.1.5:8000/api/v1'),
      'http://192.168.1.5:8000'
    );
  });
});

describe('Expo SDK 58 multipart file parts', () => {
  it('appends a bytes-backed part, never a {uri,name,type} part or Blob view', async () => {
    const appendedParts: Array<[string, unknown]> = [];
    const form = {
      append: (field: string, value: unknown) => {
        appendedParts.push([field, value]);
      },
    } as unknown as FormData;
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0x00]);
    const appended = await appendLocalFilePart(
      form,
      'file',
      {
        name: 'cache.jpg',
        type: 'image/jpeg',
        size: bytes.byteLength,
        exists: true,
        bytes: async () => bytes,
      },
      { fileName: 'strip.jpg', mimeType: 'image/jpeg', fallbackFileName: 'strip.jpg' }
    );
    assert.deepEqual(appended, {
      fileName: 'strip.jpg',
      mimeType: 'image/jpeg',
      byteLength: 4,
    });
    assert.equal(appendedParts[0]?.[0], 'file');
    const part = appendedParts[0]?.[1] as {
      name?: string;
      type?: string;
      uri?: string;
      bytes?: () => Promise<Uint8Array>;
    };
    assert.equal(part.name, 'strip.jpg');
    assert.equal(part.type, 'image/jpeg');
    assert.equal(part.uri, undefined);
    assert.equal(typeof part.bytes, 'function');
    assert.deepEqual(await part.bytes?.(), bytes);
  });

  it('classifies timeout and real network messages distinctly', () => {
    assert.equal(
      classifyHttpFailure(new HttpRequestError('timeout', 'Request timed out after 10ms', 10)).kind,
      'timeout'
    );
    const failure = classifyHttpFailure(new Error('Unsupported FormDataPart implementation'));
    assert.equal(failure.kind, 'network');
    assert.match(failure.message, /Unsupported FormDataPart/);
  });
});

describe('home status summary (calm one-card presentation)', () => {
  const fullEngine = {
    source: 'backend_engine',
    counts_are_computed: true,
    evidence_status: 'FULL',
    provenance: { ddinter_available: true },
  };

  it('patient-simple dangerous card + plain gaps line, counts in doctor layer', () => {
    const evaluation = normalizeEvaluateResponse({
      ...fullEngine,
      status: 'ACTION_REQUIRED',
      grouped_cards: [
        { id: 'a', severity: 'major', delta_status: 'new_delta' },
        { id: 'b', severity: 'major', delta_status: 'new_delta' },
        { id: 'c', severity: 'moderate', delta_status: 'baseline_visible' },
        { id: 'd', severity: 'moderate', delta_status: 'baseline_visible' },
        { id: 'e', severity: 'minor', delta_status: 'baseline_visible' },
      ],
      unassessed: [{ type: 'unknown_severity_pairs', pair_count: 8 }],
    });
    const summary = buildHomeStatusSummary(evaluation);
    // Patient layer: one plain state + line + gaps line, no counts/jargon.
    assert.equal(summary.headline, '🔴 Dangerous — ask doctor first');
    assert.ok(summary.segments.some((s) => s.includes('could not be checked')));
    for (const seg of [summary.headline, ...summary.segments]) {
      assert.equal(containsTechnicalWords(seg), false, seg);
      assert.ok(!/\b8\b/.test(seg), seg);
    }
    // Counts live in the doctor layer instead.
    assert.equal(buildPatientView(evaluation).doctor.counts.unknownSeverityPairs, 8);
    // Complete live-engine result: unknown pairs are incomplete, not degraded.
    assert.equal(summary.isTrulyDegraded, false);
    assert.equal(summary.degradedLine, null);
    assert.equal(summary.isAssessedClear, false);
    assert.equal(summary.tone, 'major');
    assert.equal(summary.hasNewGradedAlerts, true);
    assert.equal(summary.detailCount, 6);
  });

  it('unknown-only baseline is could-not-check, never green, never degraded', () => {
    const evaluation = normalizeEvaluateResponse({
      ...fullEngine,
      status: 'UNASSESSED_PRESENT',
      grouped_cards: [],
      unassessed: [{ type: 'unknown_severity_pairs', pair_count: 8 }],
    });
    const summary = buildHomeStatusSummary(evaluation, 1);
    assert.equal(summary.tone, 'unassessed');
    assert.equal(summary.isAssessedClear, false);
    assert.equal(summary.isTrulyDegraded, false);
    assert.equal(summary.headline, '⚪ Could not check — ask pharmacist');
    assert.ok(summary.segments.some((s) => s.includes('could not check')));
    assert.equal(summary.hasNewGradedAlerts, false);
  });

  it('offline/degraded results keep one degraded line and never look clear', () => {
    const evaluation = buildOfflineFallbackEvaluation(
      ['Telma-H', 'Glycomet-GP 1', 'Atorva 20', 'Ecosprin 75'],
      [],
      { egfr: 62, potassium: 4.2, age: 68 },
      true
    );
    const summary = buildHomeStatusSummary(evaluation);
    assert.equal(summary.isTrulyDegraded, true);
    assert.match(summary.degradedLine ?? '', /could not reach the checking service/);
    assert.equal(summary.isAssessedClear, false);
    assert.notEqual(summary.tone, 'clear');
  });

  it('green only for a complete assessed-clear live-engine check', () => {
    const evaluation = normalizeEvaluateResponse({
      ...fullEngine,
      status: 'NO_NEW_ALERTS_ASSESSED',
      grouped_cards: [],
      unassessed: [],
    });
    const summary = buildHomeStatusSummary(evaluation);
    assert.equal(summary.tone, 'clear');
    assert.equal(summary.isAssessedClear, true);
    assert.equal(summary.degradedLine, null);
    // A topical notice alone revokes the green tone.
    const withTopical = buildHomeStatusSummary(evaluation, 1);
    assert.notEqual(withTopical.tone, 'clear');
    assert.equal(withTopical.isAssessedClear, false);
  });
});

describe('voice discoverability examples', () => {
  it('keeps 3 locked chips and adds 3 example chips per language (6 total)', () => {
    for (const lang of ['en-IN', 'te-IN'] as const) {
      assert.equal(VOICE_CHIPS[lang].length, 3);
      assert.equal(VOICE_EXAMPLE_CHIPS[lang].length, 3);
      assert.deepEqual(
        VOICE_EXAMPLE_CHIPS[lang].map((c) => c.id),
        ['why-flagged', 'labs', 'what-changed']
      );
    }
  });

  it('rotating hint covers interactions/labs/why/changed/discharge and wraps', () => {
    const en = VOICE_ROTATING_EXAMPLES['en-IN'].join(' ');
    for (const topic of ['interactions', 'flagged', 'lab', 'changed', 'discharge']) {
      assert.ok(en.toLowerCase().includes(topic), topic);
    }
    assert.equal(getRotatingVoiceExample('en-IN', 0), VOICE_ROTATING_EXAMPLES['en-IN'][0]);
    assert.equal(
      getRotatingVoiceExample('en-IN', VOICE_ROTATING_EXAMPLES['en-IN'].length),
      VOICE_ROTATING_EXAMPLES['en-IN'][0]
    );
    assert.equal(
      getRotatingVoiceExample('te-IN', -1),
      VOICE_ROTATING_EXAMPLES['te-IN'][VOICE_ROTATING_EXAMPLES['te-IN'].length - 1]
    );
  });
});

describe('fail-closed evaluation normalization', () => {
  it('never manufactures assessed-clear from missing provenance', () => {
    const norm = normalizeEvaluateResponse({ status: 'NO_NEW_ALERTS_ASSESSED' });
    assert.equal(norm.status, 'UNASSESSED');
    assert.equal(norm.degraded, true);
    assert.notEqual(norm.source, 'backend_engine');
  });
});

describe('patient-simple 4-state result layer', () => {
  const fullEngine = {
    source: 'backend_engine',
    counts_are_computed: true,
    evidence_status: 'FULL',
    provenance: { ddinter_available: true },
  };
  const salts = (addedBrand: string, addedSalt: string) => [
    { name: 'telmisartan', source_brand: 'Telma-H', origin: 'baseline' },
    { name: addedSalt, source_brand: addedBrand, origin: 'addition' },
  ];
  const patientText = (v: ReturnType<typeof buildPatientView>) =>
    [v.headline, v.patientLine, v.gapsLine ?? ''].join(' ');

  it('Pan 40 moderate + gaps: 🟡 check, plain line naming both, gaps line, no jargon/counts', () => {
    const evaluation = normalizeEvaluateResponse({
      ...fullEngine,
      status: 'ACTION_REQUIRED',
      salts: salts('Pan 40', 'pantoprazole'),
      grouped_cards: [
        {
          id: 'pan',
          severity: 'moderate',
          delta_status: 'new_delta',
          title: 'Reduced antiplatelet effect',
          mechanism_and_source:
            'Pantoprazole may reduce activation. Pantoprazole may reduce activation.',
          sub_alerts: [
            {
              pair: ['pantoprazole', 'telmisartan'],
              severity: 'moderate',
              mechanism: 'Pantoprazole may reduce activation.',
              source: 'DDInter 2.0',
            },
          ],
          provenance: [
            { type: 'DDINTER_2_0', note: 'Pantoprazole may reduce activation.' },
          ],
        },
      ],
      unassessed: [{ type: 'unknown_severity_pairs', pair_count: 3 }],
    });
    const view = buildPatientView(evaluation);
    assert.equal(view.state, 'check');
    assert.equal(view.headline, 'Check with doctor');
    assert.match(view.patientLine, /Pan 40/);
    assert.match(view.patientLine, /Telma-H/);
    assert.equal(
      view.gapsLine,
      'Some combinations could not be checked — ask pharmacist.'
    );
    assert.equal(containsTechnicalWords(patientText(view)), false, patientText(view));
    assert.ok(!/\b3\b/.test(patientText(view)));
    // Doctor layer: pair names + severity + source + counts, mechanism once.
    assert.equal(view.doctor.pairs[0].pairLabel, 'Pantoprazole + Telmisartan');
    assert.equal(view.doctor.pairs[0].severity, 'moderate');
    assert.equal(view.doctor.pairs[0].source, 'DDInter 2.0');
    assert.equal(view.doctor.counts.unknownSeverityPairs, 3);
    const mech = view.doctor.pairs[0].mechanism;
    assert.equal(mech.split('may reduce activation').length - 1, 1);
    // Card mechanism + provenance copies of the same sentence are dropped.
    assert.equal(view.doctor.cardRows[0].mechanism, '');
    assert.equal(view.doctor.cardRows[0].provenance.length, 0);
  });

  it('ORS major: 🔴 dangerous wins over moderate and gaps', () => {
    const evaluation = normalizeEvaluateResponse({
      ...fullEngine,
      status: 'ACTION_REQUIRED',
      salts: salts('ORS', 'potassium chloride'),
      grouped_cards: [
        { id: 'm', severity: 'moderate', delta_status: 'new_delta' },
        {
          id: 'ors',
          severity: 'major',
          delta_status: 'new_delta',
          sub_alerts: [
            { pair: ['potassium chloride', 'telmisartan'], severity: 'major' },
          ],
        },
      ],
      unassessed: [{ type: 'pair_coverage_gap', pair_count: 2 }],
    });
    const view = buildPatientView(evaluation);
    assert.equal(view.state, 'dangerous');
    assert.equal(view.headline, 'Dangerous — ask doctor first');
    assert.match(view.patientLine, /ORS/);
    assert.ok(view.gapsLine);
    assert.equal(view.doctor.counts.coverageGapPairs, 2);
    assert.equal(containsTechnicalWords(patientText(view)), false);
  });

  it('Benadryl moderate + variant to confirm: 🟡 with gaps line, never green', () => {
    const evaluation = normalizeEvaluateResponse({
      ...fullEngine,
      status: 'ACTION_REQUIRED',
      salts: salts('Benadryl', 'diphenhydramine'),
      grouped_cards: [{ id: 'b', severity: 'moderate', delta_status: 'new_delta' }],
      unassessed: [
        { type: 'variant_confirm', input: 'Benadryl variant', detail: 'Confirm exact variant.' },
      ],
    });
    const view = buildPatientView(evaluation);
    assert.equal(view.state, 'check');
    assert.match(view.patientLine, /Benadryl/);
    assert.ok(view.gapsLine);
    assert.equal(view.doctor.counts.otherUnassessed, 1);
  });

  it('cetirizine 0 graded + unknown gaps: ⚪ could not check, not green', () => {
    const evaluation = normalizeEvaluateResponse({
      ...fullEngine,
      status: 'UNASSESSED_PRESENT',
      salts: salts('Cetirizine', 'cetirizine'),
      grouped_cards: [],
      unassessed: [{ type: 'unknown_severity_pairs', pair_count: 4 }],
    });
    const view = buildPatientView(evaluation);
    assert.equal(view.state, 'could_not_check');
    assert.equal(view.headline, 'Could not check — ask pharmacist');
    assert.match(view.patientLine, /Cetirizine/);
    assert.equal(view.gapsLine, null);
    assert.equal(containsTechnicalWords(patientText(view)), false);
  });

  it('minor only maps to 🟡 check, never green; green only when complete and clear', () => {
    const minorEval = normalizeEvaluateResponse({
      ...fullEngine,
      status: 'ACTION_REQUIRED',
      grouped_cards: [{ id: 'mi', severity: 'minor', delta_status: 'new_delta' }],
      unassessed: [],
    });
    assert.equal(buildPatientView(minorEval).state, 'check');

    const clearEval = normalizeEvaluateResponse({
      ...fullEngine,
      status: 'NO_NEW_ALERTS_ASSESSED',
      grouped_cards: [],
      unassessed: [],
    });
    const clear = buildPatientView(clearEval);
    assert.equal(clear.state, 'no_problem');
    assert.equal(
      clear.headline,
      'No problem found in the pairs we could check'
    );
    assert.ok(!/safe/i.test(patientText(clear)));
    // A topical (skin) item revokes green.
    assert.equal(
      buildPatientView(clearEval, { topicalCount: 1 }).state,
      'could_not_check'
    );
  });

  it('backend patient_line is used when plain, dropped when technical', () => {
    const plain = normalizeEvaluateResponse({
      ...fullEngine,
      status: 'ACTION_REQUIRED',
      grouped_cards: [
        {
          id: 'x',
          severity: 'moderate',
          delta_status: 'new_delta',
          patient_line: 'Pan 40 may not suit your regular Telma-H. Please check with your doctor.',
        },
      ],
      unassessed: [],
    });
    assert.match(buildPatientView(plain).patientLine, /^Pan 40 may not suit/);

    const technical = normalizeEvaluateResponse({
      ...fullEngine,
      status: 'ACTION_REQUIRED',
      grouped_cards: [
        {
          id: 'x',
          severity: 'moderate',
          delta_status: 'new_delta',
          patient_line: 'DDInter moderate severity pair, coverage gap remains.',
        },
      ],
      unassessed: [],
    });
    const view = buildPatientView(technical);
    assert.equal(containsTechnicalWords(view.patientLine), false, view.patientLine);
    assert.ok(!view.patientLine.includes('DDInter'));
  });

  it('mechanism_overlay OBJECT: doctor mechanism/caveat/badge/sources shown, patient layer clean', () => {
    // Backend-realistic payload: sub_alerts[].mechanism_overlay is an
    // object (or null), never a string.
    const evaluation = normalizeEvaluateResponse({
      ...fullEngine,
      status: 'ACTION_REQUIRED',
      salts: salts('Pan 40', 'pantoprazole'),
      grouped_cards: [
        {
          id: 'pan-hctz',
          severity: 'moderate',
          delta_status: 'new_delta',
          title: 'Magnesium lowering',
          patient_line:
            'If this acidity medicine is used for a long time, it and the water tablet in your BP medicine can both lower magnesium, an important body salt. Please ask your doctor whether a blood test is needed.',
          sub_alerts: [
            {
              pair: ['hydrochlorothiazide', 'pantoprazole'],
              severity: 'moderate',
              mechanism:
                'DDInter 2.0 severity row; bulk data carries no mechanism text.',
              mechanism_overlay: {
                mechanism:
                  'Additive magnesium lowering with prolonged use (hypothesised, not proven).',
                patient_line:
                  'Both can lower magnesium, an important body salt.',
                badge: 'clinician-review-pending',
                sources: [
                  {
                    title: 'Pantoprazole prescribing information (DailyMed)',
                    url: 'https://dailymed.nlm.nih.gov/example',
                    accessed: '2026-12-25',
                  },
                ],
                caveat: 'Duration-dependent; not proven at short courses.',
                evidence_strength: 'label_warning_duration_dependent',
                clinician_action: 'Consider serum magnesium monitoring.',
              },
            },
            {
              pair: ['pantoprazole', 'telmisartan'],
              severity: 'moderate',
              mechanism: 'Base mechanism when overlay is null.',
              mechanism_overlay: null,
            },
            {
              pair: ['atorvastatin', 'pantoprazole'],
              severity: 'minor',
              mechanism: 'Base mechanism when overlay mechanism is empty.',
              mechanism_overlay: { mechanism: '', badge: 'x', sources: [] },
            },
          ],
        },
      ],
      unassessed: [],
    });
    const view = buildPatientView(evaluation);
    const overlayPair = view.doctor.pairs[0];
    assert.match(overlayPair.mechanism, /Additive magnesium lowering/);
    assert.equal(overlayPair.overlayBadge, 'clinician-review-pending');
    assert.match(overlayPair.overlayCaveat ?? '', /Duration-dependent/);
    assert.equal(
      overlayPair.overlayEvidenceStrength,
      'label_warning_duration_dependent'
    );
    assert.match(overlayPair.overlaySources?.[0] ?? '', /DailyMed/);
    assert.match(overlayPair.action ?? '', /serum magnesium/);
    // Null / empty-mechanism overlays fall through to sub.mechanism.
    assert.equal(
      view.doctor.pairs[1].mechanism,
      'Base mechanism when overlay is null.'
    );
    assert.equal(
      view.doctor.pairs[2].mechanism,
      'Base mechanism when overlay mechanism is empty.'
    );
    // "body salt" plain line is shown, not dropped for the word salt.
    assert.match(view.patientLine, /body salt/);
    // No overlay/doctor detail leaks into the patient layer.
    assert.ok(!/hypothesised|clinician-review|DailyMed|Duration-dependent/.test(patientText(view)));
  });

  it('containsTechnicalWords rejects salt names, counts and directive/all-clear phrasing', () => {
    for (const salt of [
      'telmisartan',
      'pantoprazole',
      'atorvastatin',
      'hydrochlorothiazide',
      'diphenhydramine',
      'potassium chloride',
      'sodium citrate',
      'glimepiride',
      'metformin',
      'aspirin',
    ]) {
      assert.equal(
        containsTechnicalWords(`This may clash with ${salt}. Ask your doctor.`),
        true,
        salt
      );
    }
    for (const line of [
      'We found 3 pairs to check with your doctor.',
      'There are 2 alerts for your doctor.',
      'Stop this medicine and ask your doctor.',
      'Start this medicine after asking your doctor.',
      'Do not take this with your regular medicine.',
      "Don't take this with your regular medicine.",
      'You can take this with your regular medicine.',
      'No conflicts were found in the pairs we could check.',
      'No conflict was found.',
      'All clear for your regular medicines.',
      'All-clear for your regular medicines.',
      'A hidden salt duplication needs a doctor check.',
    ]) {
      assert.equal(containsTechnicalWords(line), true, line);
    }
    // Plain phrases stay allowed, including "body salt".
    for (const line of [
      'Both can lower magnesium, an important body salt. Please ask your doctor.',
      'Pan 40 may not suit your regular Telma-H. Please check with your doctor.',
      'This drink contains potassium, and your BP medicine can also raise potassium.',
      'No problem found in the pairs we could check',
    ]) {
      assert.equal(containsTechnicalWords(line), false, line);
    }
  });

  it('backend patient_line naming a salt or giving a directive is dropped for fallback', () => {
    for (const badLine of [
      'Pantoprazole may not suit telmisartan. Please check with your doctor.',
      'You can take Pan 40 with your regular medicine.',
      'All clear: no conflicts in 3 pairs.',
    ]) {
      const evaluation = normalizeEvaluateResponse({
        ...fullEngine,
        status: 'ACTION_REQUIRED',
        salts: salts('Pan 40', 'pantoprazole'),
        grouped_cards: [
          {
            id: 'x',
            severity: 'moderate',
            delta_status: 'new_delta',
            patient_line: badLine,
            sub_alerts: [
              { pair: ['pantoprazole', 'telmisartan'], severity: 'moderate' },
            ],
          },
        ],
        unassessed: [],
      });
      const view = buildPatientView(evaluation);
      assert.ok(!view.patientLine.includes(badLine), badLine);
      assert.match(view.patientLine, /Pan 40/);
      assert.equal(containsTechnicalWords(view.patientLine), false, view.patientLine);
    }
  });

  it('source_brand null: fallback names added medicine, never regular salt, correct grammar', () => {
    const noBrands = normalizeEvaluateResponse({
      ...fullEngine,
      status: 'ACTION_REQUIRED',
      salts: [
        { name: 'telmisartan', source_brand: null, origin: 'baseline' },
        { name: 'pantoprazole', source_brand: null, origin: 'addition' },
      ],
      grouped_cards: [
        {
          id: 'x',
          severity: 'moderate',
          delta_status: 'new_delta',
          sub_alerts: [
            { pair: ['pantoprazole', 'telmisartan'], severity: 'moderate' },
          ],
        },
      ],
      unassessed: [],
    });
    const view = buildPatientView(noBrands);
    assert.equal(
      view.patientLine,
      'Pantoprazole may not suit one of your regular medicines. Please check with your doctor.'
    );
    assert.ok(!/telmisartan|each other/i.test(view.patientLine));

    const addedBrandOnly = normalizeEvaluateResponse({
      ...fullEngine,
      status: 'ACTION_REQUIRED',
      salts: [
        { name: 'telmisartan', source_brand: null, origin: 'baseline' },
        { name: 'pantoprazole', source_brand: 'Pan 40', origin: 'addition' },
      ],
      grouped_cards: [
        {
          id: 'x',
          severity: 'moderate',
          delta_status: 'new_delta',
          sub_alerts: [
            { pair: ['pantoprazole', 'telmisartan'], severity: 'moderate' },
          ],
        },
      ],
      unassessed: [],
    });
    assert.equal(
      buildPatientView(addedBrandOnly).patientLine,
      'Pan 40 may not suit one of your regular medicines. Please check with your doctor.'
    );
  });

  it('dedupeSentences removes a repeated mechanism sentence', () => {
    assert.equal(
      dedupeSentences('Raises bleeding risk. Raises bleeding risk. Monitor INR.'),
      'Raises bleeding risk. Monitor INR.'
    );
  });
});

describe('did-you-mean search (confirm-required, never auto-add)', () => {
  it('citrizen suggests Cetirizine first and requires confirmation', () => {
    const results = fuzzySearchSeed('citrizen', 6);
    assert.ok(results.length > 0);
    assert.equal(results[0].name, 'Cetirizine');
    assert.equal(getDidYouMean('citrizen', results)?.name, 'Cetirizine');
    assert.equal(isExactSearchMatch('citrizen', results), false);
  });

  it('correct cetirizine is exact, Cetirizine first, no did-you-mean', () => {
    const results = fuzzySearchSeed('cetirizine', 6);
    assert.equal(results[0].name, 'Cetirizine');
    assert.equal(getDidYouMean('cetirizine', results), null);
    assert.equal(isExactSearchMatch('cetirizine', results), true);
  });

  it('unmapped text yields no suggestion to silently add', () => {
    const results = fuzzySearchSeed('xyzqqunknown', 6);
    assert.equal(results.length, 0);
    assert.equal(getDidYouMean('xyzqqunknown', results), null);
  });
});

import { PdfExportError, runPdfExport, type PdfExportDeps } from '../src/lib/pdfExportLogic';

describe('runPdfExport (Save summary as PDF)', () => {
  const okDeps = (over: Partial<PdfExportDeps> = {}): PdfExportDeps => ({
    printToFile: async () => ({ uri: 'file:///cache/summary.pdf' }),
    verifyFile: () => true,
    isShareAvailable: async () => true,
    shareFile: async () => {},
    printHtml: async () => {},
    ...over,
  });

  it('shares the verified generated PDF', async () => {
    let sharedUri = '';
    const out = await runPdfExport('<html>summary</html>', okDeps({
      shareFile: async (uri) => { sharedUri = uri; },
    }));
    assert.deepEqual(out, { kind: 'shared', uri: 'file:///cache/summary.pdf' });
    assert.equal(sharedUri, 'file:///cache/summary.pdf');
  });

  it('falls back to native print dialog when sharing unavailable', async () => {
    let printed = '';
    const out = await runPdfExport('<html>s</html>', okDeps({
      isShareAvailable: async () => false,
      printHtml: async (h) => { printed = h; },
    }));
    assert.equal(out.kind, 'print_dialog');
    assert.equal(printed, '<html>s</html>');
  });

  it('falls back to print dialog when generation rejects or file empty', async () => {
    const out1 = await runPdfExport('<html>s</html>', okDeps({
      printToFile: async () => { throw new Error('native print failed'); },
    }));
    assert.equal(out1.kind, 'print_dialog');
    const out2 = await runPdfExport('<html>s</html>', okDeps({ verifyFile: () => false }));
    assert.equal(out2.kind, 'print_dialog');
  });

  it('throws readable PdfExportError, never silent, when every path fails', async () => {
    await assert.rejects(
      runPdfExport('<html>s</html>', okDeps({
        shareFile: async () => { throw new Error('no activity'); },
        printHtml: async () => { throw new Error('printer unavailable'); },
      })),
      (err: unknown) => err instanceof PdfExportError && /Could not save the summary PDF/.test(err.message)
    );
    await assert.rejects(runPdfExport('  ', okDeps()), PdfExportError);
  });

  it('maps print-dialog cancel to a neutral outcome, not an error', async () => {
    // expo-print iOS cancel rejections:
    for (const message of ['Printing did not complete', 'Printer picker has been cancelled']) {
      const out = await runPdfExport('<html>s</html>', okDeps({
        isShareAvailable: async () => false,
        printHtml: async () => { throw new Error(message); },
      }));
      assert.equal(out.kind, 'print_cancelled', message);
    }
  });

  it('bounds a hung native stage with timeout then falls back', async () => {
    const out = await runPdfExport('<html>s</html>', okDeps({
      printToFile: () => new Promise(() => {}),
    }), 30);
    assert.equal(out.kind, 'print_dialog');
  });
});
