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
  normalizeEvaluateResponse,
  normalizeHealth,
  parseApiError,
  validateEvaluateRequest,
} from '../src/lib/apiAdapter';
import { fuzzySearchSeed, lookupOverlayEntry } from '../src/lib/fuzzySearch';
import {
  buildVoiceCacheKey,
  buildVoiceQueryPayload,
  formatVoiceProvider,
  getVoiceGatePresentation,
  normalizeVoiceHealth,
  normalizeVoiceQueryResponse,
  setVoiceCacheEntry,
  VOICE_CACHE_CAP,
  VOICE_CHIPS,
  type VoiceQueryResponse,
} from '../src/lib/voiceLogic';
import { detectPhi } from '../src/lib/phi';
import { scrubLadip, scrubLadipDeep } from '../src/lib/scrub';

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
    assert.equal(formatVoiceProvider(null), 'Phone Voice');
    assert.equal(getVoiceGatePresentation('EMERGENCY_GUARD', 'en-IN').tone, 'urgent');
    assert.equal(getVoiceGatePresentation('TOPICAL_NOT_SYSTEMIC', 'te-IN').tone, 'topical');
    assert.equal(normalizeVoiceHealth({ status: 'ok', stt: null, tts: null }).ttsAvailable, false);
  });
});
