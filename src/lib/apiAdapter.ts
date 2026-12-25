import seedData from '../data/seed.json';
import { lookupOverlayEntry } from './fuzzySearch';
import { scrubLadip } from './scrub';

export const API_LIMITS = {
  maxBaselineItems: 20,
  maxCombinedItems: 24,
  maxDrugNameChars: 80,
} as const;

export interface ApiLabs {
  egfr?: number | null;
  inr?: number | null;
  potassium?: number | null;
  age?: number | null;
}

export interface EvaluateRequestPayload {
  case_id?: string;
  baseline: string[];
  additions: string[];
  drugs?: string[];
  labs: ApiLabs;
  baseline_reviewed: boolean;
}

export interface NormalizedOmegaLeg {
  legId: string;
  eventPt: string;
  omega: number | null;
  omega025: number | null;
  omegaSignal: boolean;
  classProxyInvolved: boolean;
  interpretation: string;
  context: string | null;
}

export interface NormalizedProvenanceItem {
  type: string;
  label: string;
  detail: string;
  level?: string;
  citationUrl?: string | null;
  omegaLegs?: NormalizedOmegaLeg[];
}

export interface NormalizedSubAlert {
  /** Pair names exactly as the backend sent them, e.g. ['pantoprazole', 'clopidogrel']. */
  pair: string[];
  severity: 'major' | 'moderate' | 'minor' | 'unknown';
  mechanism: string;
  action: string | null;
  source: string | null;
  /** Doctor-layer only: mechanism-overlay caveat/badge/evidence/sources. */
  overlayCaveat?: string | null;
  overlayBadge?: string | null;
  overlayEvidenceStrength?: string | null;
  overlaySources?: string[];
}

export interface NormalizedCard {
  id: string;
  syndrome: string;
  title: string;
  severity: 'major' | 'moderate' | 'minor' | 'unknown';
  deltaStatus: string;
  isDelta?: boolean;
  mechanism: string;
  action: string;
  labToOrder: string | null;
  salts: string[];
  provenance: NormalizedProvenanceItem[];
  sourceKind: 'grouped' | 'lab' | 'duplication';
  /** Optional plain-language patient line from the backend (grouped_cards[].patient_line). */
  patientLine?: string | null;
  /** Pair-level detail for the doctor & pharmacist layer (grouped_cards[].sub_alerts). */
  subAlerts?: NormalizedSubAlert[];
}

export interface NormalizedUnassessed {
  input: string;
  origin: string;
  type: string;
  banner: string;
  detail: string | null;
  /** Doctor-layer only: how many pairs this item covers, when the backend says. */
  pairCount?: number;
  /** Doctor-layer only: the pairs themselves, when the backend sends them. */
  pairs?: string[][];
}

export interface NormalizedEvaluation {
  status: string;
  source: 'backend_engine' | 'backend_fallback' | 'offline_demo_fallback' | 'unknown';
  countsAreComputed: boolean;
  degraded: boolean;
  evidenceStatus: string;
  degradedWarning: string | null;
  evaluatedInMs: number | null;
  staticAlertCount: number | null;
  staticCountsByLevel: { major: number; moderate: number; minor: number } | null;
  newAlertCardCount: number | null;
  baselineVisibleCardCount: number | null;
  collapsedBaselineCount: number;
  groupedCards: NormalizedCard[];
  labAlerts: NormalizedCard[];
  duplicationAlerts: NormalizedCard[];
  unassessed: NormalizedUnassessed[];
  missingLabsForCollapse: string[];
  labGateReasons: string[];
  salts: Array<{ name: string; doseMg: number | null; sourceBrand: string | null; origin: string | null }>;
  ddinterAvailable: boolean | null;
  disclaimer: string;
  hasActiveEscalation: boolean;
  baselineSummary: string | null;
}

export interface NormalizedHealth {
  reachable: boolean;
  status: 'ready' | 'degraded' | 'unavailable' | 'offline';
  ddinterLoaded: boolean;
  ddinterUniquePairs: number | null;
  ddinterRows: number | null;
  engineVersion: string | null;
  warmupStatus: string | null;
  ocrStatus: 'ready' | 'warming' | 'degraded' | 'unavailable' | 'disabled' | 'unknown';
  ocrAvailable: boolean | null;
  matcherProvenance: string | null;
  lexiconLoaded: boolean;
  lexiconCount: number | null;
  disclaimer: string;
}

export interface ParsedApiError {
  status: number;
  code: string;
  message: string;
}

const VALID_SEVERITIES = new Set(['major', 'moderate', 'minor', 'unknown']);

function asSeverity(val: unknown): 'major' | 'moderate' | 'minor' | 'unknown' {
  const s = String(val ?? 'unknown').toLowerCase();
  return VALID_SEVERITIES.has(s) ? (s as 'major' | 'moderate' | 'minor' | 'unknown') : 'unknown';
}

function asNum(val: unknown): number | null {
  return typeof val === 'number' && Number.isFinite(val) ? val : null;
}

function asStr(val: unknown): string {
  return typeof val === 'string' ? scrubLadip(val) : '';
}

/**
 * Remove duplicated sentences from mechanism/detail text. The backend
 * sometimes repeats the same mechanism sentence (mechanism_and_source
 * plus a provenance note, or the sentence twice in one field); the
 * patient/doctor layers must show it once. Comparison ignores case,
 * punctuation and extra whitespace.
 */
export function dedupeSentences(text: string): string {
  const trimmed = text.replace(/\s+/g, ' ').trim();
  if (!trimmed) return '';
  const parts = trimmed.match(/[^.!?]+[.!?]+|[^.!?]+$/g) ?? [trimmed];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of parts) {
    const sentence = part.trim();
    if (!sentence) continue;
    const key = sentence.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    out.push(sentence);
  }
  return out.join(' ');
}

/** True when two detail strings say the same thing (for de-duplicating layers). */
export function isSameDetail(a: string, b: string): boolean {
  const norm = (t: string) =>
    dedupeSentences(t).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const na = norm(a);
  return na.length > 0 && na === norm(b);
}

/**
 * Strip forbidden extra fields (like BP or weight_kg) so api_v2.Labs(extra="forbid") never 422s.
 */
export function buildSafeLabs(labs: ApiLabs | null | undefined): ApiLabs {
  const safe: ApiLabs = {};
  if (!labs) return safe;
  if (typeof labs.egfr === 'number' && Number.isFinite(labs.egfr)) safe.egfr = labs.egfr;
  if (typeof labs.inr === 'number' && Number.isFinite(labs.inr)) safe.inr = labs.inr;
  if (typeof labs.potassium === 'number' && Number.isFinite(labs.potassium)) safe.potassium = labs.potassium;
  if (typeof labs.age === 'number' && Number.isFinite(labs.age)) safe.age = labs.age;
  return safe;
}

/**
 * Validate client-side limits matching api_v2.DemoEvaluateRequest before sending.
 */
export function validateEvaluateRequest(input: {
  baseline?: string[];
  additions?: string[];
  drugs?: string[];
}): string | null {
  const clean = (arr: string[] = []) =>
    arr.map((s) => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const baseline = clean(input.baseline);
  const additions = clean(input.additions);
  const drugs = clean(input.drugs);

  if (baseline.length === 0 && additions.length === 0 && drugs.length === 0) {
    return 'Add at least one medicine before checking.';
  }
  if (baseline.length > API_LIMITS.maxBaselineItems) {
    return `Baseline exceeds ${API_LIMITS.maxBaselineItems} medicines.`;
  }
  if (additions.length > API_LIMITS.maxBaselineItems) {
    return `Additions exceed ${API_LIMITS.maxBaselineItems} medicines.`;
  }
  if (drugs.length > API_LIMITS.maxBaselineItems) {
    return `Sandbox list exceeds ${API_LIMITS.maxBaselineItems} medicines.`;
  }
  if (baseline.length + additions.length + drugs.length > API_LIMITS.maxCombinedItems) {
    return `Too many medicines combined (max ${API_LIMITS.maxCombinedItems} total).`;
  }
  for (const name of [...baseline, ...additions, ...drugs]) {
    if (name.length > API_LIMITS.maxDrugNameChars) {
      return `Medicine name exceeds ${API_LIMITS.maxDrugNameChars} characters.`;
    }
  }
  return null;
}

/**
 * Determine whether an openFDA Omega leg is molecule-specific for a drug absent from the regimen.
 * Prevents ibuprofen-specific legs from appearing on aceclofenac cards (and warfarin legs on non-warfarin cards).
 */
export function isOmegaLegAllowedForSalts(legId: string, regimenSalts: Set<string>): boolean {
  const id = legId.toLowerCase();
  if (id.includes('ibuprofen') && !regimenSalts.has('ibuprofen')) return false;
  if (id.includes('warfarin') && !regimenSalts.has('warfarin')) return false;
  if (id.includes('aceclofenac') && !regimenSalts.has('aceclofenac')) return false;
  if (id.includes('digoxin') && !regimenSalts.has('digoxin')) return false;
  if (id.includes('amiodarone') && !regimenSalts.has('amiodarone')) return false;
  return true;
}

function normalizeOmegaLeg(raw: Record<string, unknown>): NormalizedOmegaLeg | null {
  const legId = String(raw.leg_id ?? raw.id ?? '').trim();
  if (!legId) return null;
  const signal = Boolean(raw.omega_signal);
  return {
    legId,
    eventPt: asStr(raw.event_pt) || 'Event',
    omega: asNum(raw.omega),
    omega025: asNum(raw.omega_025),
    omegaSignal: signal,
    classProxyInvolved: Boolean(raw.class_proxy_involved),
    interpretation:
      asStr(raw.interpretation) ||
      (signal
        ? 'Omega_025 > 0: FAERS reporting-disproportionality corroboration only; not incidence or causality.'
        : 'Omega_025 <= 0: NO Omega signal in FAERS reporting for this leg (not evidence of safety).'),
    context: raw.context ? asStr(raw.context) : null,
  };
}

/**
 * Normalize card provenance: prefer singular OPENFDA_OMEGA_LEG entries,
 * drop wrong-molecule legs from OPENFDA_OMEGA_LEGS, and dedupe by legId.
 */
export function normalizeCardProvenance(
  rawProvenance: unknown,
  regimenSalts: Set<string>
): NormalizedProvenanceItem[] {
  if (!Array.isArray(rawProvenance)) return [];

  const hasSingularOmega = rawProvenance.some(
    (p) => p && typeof p === 'object' && (p as Record<string, unknown>).type === 'OPENFDA_OMEGA_LEG'
  );

  const items: NormalizedProvenanceItem[] = [];
  const seenLegIds = new Set<string>();

  for (const entry of rawProvenance) {
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    const type = String(rec.type ?? 'SOURCE');

    if (type === 'OPENFDA_OMEGA_LEG') {
      const leg = normalizeOmegaLeg(rec);
      if (!leg || !isOmegaLegAllowedForSalts(leg.legId, regimenSalts) || seenLegIds.has(leg.legId)) {
        continue;
      }
      seenLegIds.add(leg.legId);
      items.push({
        type,
        label: `openFDA FAERS · ${leg.legId}`,
        detail: leg.interpretation,
        omegaLegs: [leg],
      });
      continue;
    }

    if (type === 'OPENFDA_OMEGA_LEGS') {
      // Prefer singular OPENFDA_OMEGA_LEG attached by api_v2 when present.
      if (hasSingularOmega) continue;
      const rawLegs = Array.isArray(rec.legs) ? rec.legs : [];
      const filteredLegs: NormalizedOmegaLeg[] = [];
      for (const rl of rawLegs) {
        if (!rl || typeof rl !== 'object') continue;
        const leg = normalizeOmegaLeg(rl as Record<string, unknown>);
        if (!leg || !isOmegaLegAllowedForSalts(leg.legId, regimenSalts) || seenLegIds.has(leg.legId)) {
          continue;
        }
        seenLegIds.add(leg.legId);
        filteredLegs.push(leg);
      }
      if (!filteredLegs.length) continue;
      items.push({
        type,
        label: 'openFDA FAERS (2-drug+event Omega legs)',
        detail:
          asStr(rec.note) ||
          'Reporting disproportionality only; negative omega_025 legs are non-signals.',
        omegaLegs: filteredLegs,
      });
      continue;
    }

    const labelMap: Record<string, string> = {
      DDINTER_2_0: 'DDInter 2.0 (CC BY-NC-SA 4.0)',
      CURATED_OVERLAY_FILE: 'Cited Curated Overlay (review pending)',
      CURATED_OVERLAY: 'Mechanistic Overlay (review pending)',
      MECHANISTIC_CLASS_RULE: 'Mechanistic Class Rule',
      LAB_RULE: 'Lab Threshold Rule',
    };
    items.push({
      type,
      label: labelMap[type] || scrubLadip(type.replace(/_/g, ' ')),
      detail: asStr(rec.note || rec.detail || rec.citation_status || rec.source || ''),
      level: rec.level ? String(rec.level) : undefined,
      citationUrl: typeof rec.citation_url === 'string' ? rec.citation_url : null,
    });
  }

  return items;
}

function collectSaltsFromCard(raw: Record<string, unknown>): string[] {
  const out = new Set<string>();
  if (typeof raw.salt === 'string' && raw.salt.trim()) {
    out.add(raw.salt.trim().toLowerCase());
  }
  if (Array.isArray(raw.salts)) {
    for (const s of raw.salts) {
      if (typeof s === 'string' && s.trim()) out.add(s.trim().toLowerCase());
    }
  }
  if (Array.isArray(raw.sub_alerts)) {
    for (const sa of raw.sub_alerts) {
      if (!sa || typeof sa !== 'object') continue;
      const sub = sa as Record<string, unknown>;
      if (typeof sub.salt === 'string' && sub.salt.trim()) out.add(sub.salt.toLowerCase());
      if (Array.isArray(sub.pair)) {
        for (const p of sub.pair) if (typeof p === 'string') out.add(p.toLowerCase());
      }
      if (Array.isArray(sub.salts)) {
        for (const p of sub.salts) if (typeof p === 'string') out.add(p.toLowerCase());
      }
    }
  }
  return Array.from(out);
}

function normalizeSubAlerts(raw: unknown): NormalizedSubAlert[] {
  if (!Array.isArray(raw)) return [];
  const out: NormalizedSubAlert[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const sub = entry as Record<string, unknown>;
    let pair: string[] = [];
    if (Array.isArray(sub.pair)) {
      pair = sub.pair
        .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
        .map((x) => scrubLadip(x.trim()));
    } else if (typeof sub.pair === 'string' && sub.pair.trim()) {
      pair = sub.pair.split(/\s*\+\s*|\s*\/\s*/).map((x) => scrubLadip(x.trim())).filter(Boolean);
    }
    if (pair.length === 0 && Array.isArray(sub.salts)) {
      pair = sub.salts
        .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
        .map((x) => scrubLadip(x.trim()));
    }
    // Backend mechanism_overlay is an OBJECT or null:
    // {mechanism, patient_line, badge, sources, caveat,
    //  evidence_strength, clinician_action} — never a string. Read
    // .mechanism off it (a plain string is still tolerated), and fall
    // through to sub.mechanism when the overlay is null/empty, so the
    // doctor drawer never blanks on overlay pairs (ORS/Pan 40/Benadryl).
    const overlayRaw = sub.mechanism_overlay;
    const overlay =
      overlayRaw && typeof overlayRaw === 'object'
        ? (overlayRaw as Record<string, unknown>)
        : null;
    const firstMechanism = (...vals: unknown[]): string => {
      for (const v of vals) {
        if (typeof v === 'string' && v.trim()) return asStr(v);
        if (v && typeof v === 'object') {
          const inner = (v as Record<string, unknown>).mechanism;
          if (typeof inner === 'string' && inner.trim()) return asStr(inner);
        }
      }
      return '';
    };
    const mechanism = dedupeSentences(
      firstMechanism(
        overlayRaw,
        sub.overlay_mechanism,
        sub.mechanism_note,
        sub.overlay_note,
        sub.cited_mechanism,
        sub.mechanism_and_source,
        sub.mechanism,
        sub.detail
      )
    );
    const overlaySources: string[] = [];
    if (overlay && Array.isArray(overlay.sources)) {
      for (const s of overlay.sources) {
        if (typeof s === 'string' && s.trim()) {
          overlaySources.push(scrubLadip(s.trim()));
        } else if (s && typeof s === 'object') {
          const rec = s as Record<string, unknown>;
          const title = typeof rec.title === 'string' ? rec.title.trim() : '';
          const url = typeof rec.url === 'string' ? rec.url.trim() : '';
          const label = title && url ? `${title} (${url})` : title || url;
          if (label) overlaySources.push(scrubLadip(label));
        }
      }
    }
    const sourceRaw =
      sub.source ?? sub.provenance_type ?? sub.evidence_source ?? null;
    out.push({
      pair,
      severity: asSeverity(sub.severity ?? sub.level),
      mechanism,
      action:
        asStr(
          sub.safer_alternative_or_cap ??
            sub.safer_alternative ??
            sub.action ??
            overlay?.clinician_action
        ) || null,
      source: typeof sourceRaw === 'string' && sourceRaw.trim() ? scrubLadip(sourceRaw.trim()) : null,
      overlayCaveat: overlay ? asStr(overlay.caveat) || null : null,
      overlayBadge: overlay ? asStr(overlay.badge) || null : null,
      overlayEvidenceStrength: overlay
        ? asStr(overlay.evidence_strength) || null
        : null,
      overlaySources,
    });
  }
  return out;
}

function normalizeCard(
  raw: Record<string, unknown>,
  sourceKind: 'grouped' | 'lab' | 'duplication',
  regimenSalts: Set<string>,
  index: number
): NormalizedCard {
  const syndrome = String(raw.syndrome ?? sourceKind);
  // Match evaluate.py's duplication card ID ("duplication:<salt|headline>") so dedupe works.
  const defaultId =
    sourceKind === 'duplication'
      ? `duplication:${String(raw.salt ?? raw.headline ?? index)}`
      : `${sourceKind}:${syndrome}:${index}`;
  const id = String(raw.id ?? defaultId);
  const title = asStr(raw.title ?? raw.headline ?? syndrome) || 'Clinical review item';
  const mechanism =
    dedupeSentences(
      asStr(raw.mechanism_and_source ?? raw.mechanism ?? raw.detail)
    ) || 'Review this finding with the prescribing clinician.';
  const action =
    asStr(raw.safer_alternative_or_cap ?? raw.safer_alternative ?? raw.action) ||
    'For clinician review.';
  const labToOrder = raw.lab_to_order ? asStr(raw.lab_to_order) : null;
  const isDelta = typeof raw.is_delta === 'boolean' ? raw.is_delta : undefined;
  const deltaStatus = String(
    raw.delta_status ??
      (sourceKind === 'lab'
        ? 'lab_drift'
        : isDelta === false
        ? 'baseline_visible'
        : 'new_delta')
  );

  return {
    id,
    syndrome,
    title,
    severity: asSeverity(raw.severity ?? raw.level),
    deltaStatus,
    ...(isDelta !== undefined ? { isDelta } : {}),
    mechanism,
    action,
    labToOrder,
    salts: collectSaltsFromCard(raw),
    provenance: normalizeCardProvenance(raw.provenance, regimenSalts),
    sourceKind,
    patientLine:
      typeof raw.patient_line === 'string' && raw.patient_line.trim()
        ? dedupeSentences(asStr(raw.patient_line))
        : null,
    subAlerts: normalizeSubAlerts(raw.sub_alerts),
  };
}

function deriveUnassessedLabel(u: Record<string, unknown>): string {
  if (typeof u.input === 'string' && u.input.trim()) return scrubLadip(u.input.trim());
  const type = String(u.type ?? 'unassessed');
  if (type === 'pair_coverage_gap' || type === 'unknown_severity_pairs') {
    const pairs = Array.isArray(u.pairs) ? u.pairs : [];
    const count = asNum(u.pair_count) ?? pairs.length;
    const base =
      type === 'pair_coverage_gap' ? 'Pair coverage gap' : 'Unknown-severity pairs';
    if (count > 0) return `${base} (${count} pair${count === 1 ? '' : 's'})`;
    return base;
  }
  if (type === 'class_unassessed' && Array.isArray(u.salts) && u.salts.length > 0) {
    return `Class unassessed: ${u.salts.map((s) => scrubLadip(String(s))).join(', ')}`;
  }
  if (type === 'unsupported_context' && Array.isArray(u.context) && u.context.length > 0) {
    return `Unsupported context: ${u.context.map((s) => scrubLadip(String(s))).join('; ')}`;
  }
  return scrubLadip(type.replace(/_/g, ' '));
}

/**
 * Normalize EITHER full-engine (evaluate_regimen) OR _fallback_evaluate payloads
 * into one consistent, LADIP-scrubbed UI shape.
 */
export function normalizeEvaluateResponse(raw: unknown): NormalizedEvaluation {
  const data = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const prov = (data.provenance && typeof data.provenance === 'object'
    ? data.provenance
    : {}) as Record<string, unknown>;
  const coverage = (data.coverage && typeof data.coverage === 'object'
    ? data.coverage
    : {}) as Record<string, unknown>;

  const rawSalts = Array.isArray(data.salts) ? data.salts : [];
  const salts = rawSalts
    .filter((s): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
    .map((s) => {
      const firstSource =
        Array.isArray(s.sources) && s.sources[0] && typeof s.sources[0] === 'object'
          ? (s.sources[0] as Record<string, unknown>)
          : null;
      const origin =
        typeof s.origin === 'string'
          ? s.origin
          : s.in_additions
          ? 'addition'
          : s.in_baseline
          ? 'baseline'
          : firstSource && typeof firstSource.phase === 'string'
          ? firstSource.phase
          : null;
      return {
        name: String(s.name ?? s.inn ?? '').toLowerCase(),
        doseMg: asNum(s.dose_mg ?? firstSource?.dose_mg),
        sourceBrand:
          typeof s.source_brand === 'string'
            ? s.source_brand
            : firstSource && typeof firstSource.brand === 'string'
            ? firstSource.brand
            : null,
        origin,
      };
    })
    .filter((s) => s.name.length > 0);

  const regimenSaltSet = new Set(salts.map((s) => s.name));
  // Also include aliases in case cards use USAN/INN variants.
  if (regimenSaltSet.has('acetaminophen')) regimenSaltSet.add('paracetamol');
  if (regimenSaltSet.has('acetylsalicylic acid')) regimenSaltSet.add('aspirin');

  // Fail closed: a missing/unrecognised source is NEVER assumed to be the
  // live engine. Only the three known sources keep their identity.
  const rawSource =
    typeof data.source === 'string' && data.source.trim()
      ? data.source.trim()
      : typeof prov.source === 'string' && prov.source.trim()
      ? prov.source.trim()
      : '';
  const source: NormalizedEvaluation['source'] =
    rawSource === 'backend_engine' ||
    rawSource === 'backend_fallback' ||
    rawSource === 'offline_demo_fallback'
      ? rawSource
      : 'unknown';

  // Never filter grouped_cards on new_alert_card_count or delta_status === "new_delta"
  // so Sandbox cases like Digoxin + Amiodarone (baseline_never_collapsed) always render.
  const groupedCards = (Array.isArray(data.grouped_cards) ? data.grouped_cards : [])
    .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
    .map((c, i) => normalizeCard(c, 'grouped', regimenSaltSet, i));

  const labAlerts = (Array.isArray(data.lab_alerts) ? data.lab_alerts : [])
    .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
    .map((c, i) => normalizeCard(c, 'lab', regimenSaltSet, i));

  const duplicationAlerts = (Array.isArray(data.duplication_alerts) ? data.duplication_alerts : [])
    .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === 'object'))
    .map((c, i) => normalizeCard(c, 'duplication', regimenSaltSet, i));

  const unassessed: NormalizedUnassessed[] = (Array.isArray(data.unassessed) ? data.unassessed : [])
    .filter((u): u is Record<string, unknown> => Boolean(u && typeof u === 'object'))
    .map((u) => ({
      input: deriveUnassessedLabel(u),
      origin: asStr(u.origin ?? 'unknown'),
      type: String(u.type ?? 'unassessed'),
      banner: asStr(u.banner) || 'UNASSESSED — NOT IN DATABASE (CLINICAL JUDGMENT REQUIRED)',
      detail: u.detail ? asStr(u.detail) : null,
      pairCount:
        asNum(u.pair_count) ??
        (Array.isArray(u.pairs) ? u.pairs.length : undefined),
      pairs: Array.isArray(u.pairs)
        ? u.pairs
            .map((pr) =>
              Array.isArray(pr)
                ? pr.filter((x): x is string => typeof x === 'string').map((x) => scrubLadip(x))
                : typeof pr === 'string'
                ? [scrubLadip(pr)]
                : []
            )
            .filter((pr) => pr.length > 0)
        : undefined,
    }));

  const missingLabsForCollapse = Array.isArray(prov.missing_labs_for_collapse)
    ? prov.missing_labs_for_collapse.filter((x): x is string => typeof x === 'string')
    : [];

  const labGateReasons = Array.isArray(prov.lab_gate_reasons)
    ? prov.lab_gate_reasons.filter((x): x is string => typeof x === 'string').map(scrubLadip)
    : [];

  const countsByLevelRaw =
    data.static_alert_counts_by_level && typeof data.static_alert_counts_by_level === 'object'
      ? (data.static_alert_counts_by_level as Record<string, unknown>)
      : null;

  const ddinterAvailable =
    typeof prov.ddinter_available === 'boolean'
      ? prov.ddinter_available
      : typeof coverage.ddinter_available === 'boolean'
      ? coverage.ddinter_available
      : null;

  // Fail-closed trust gate. The legit live-engine payload always carries
  // source=backend_engine, ddinter_available=true and
  // evidence_status=FULL; anything missing/unrecognised (or a degraded
  // evidence layer) makes the result degraded + UNASSESSED, never
  // assessed-clear.
  const rawEvidence =
    typeof data.evidence_status === 'string'
      ? data.evidence_status.trim().toUpperCase()
      : '';
  const evidenceKnown =
    rawEvidence === 'FULL' || rawEvidence === 'DEGRADED_DDINTER_UNAVAILABLE';
  const evidenceStatus = evidenceKnown ? rawEvidence : 'UNKNOWN';
  const trustReasons: string[] = [];
  if (source === 'unknown')
    trustReasons.push('the result source is missing or unrecognised');
  if (ddinterAvailable !== true)
    trustReasons.push('DDInter availability was not confirmed');
  if (!evidenceKnown)
    trustReasons.push('the evidence status is missing or unrecognised');
  else if (rawEvidence === 'DEGRADED_DDINTER_UNAVAILABLE')
    trustReasons.push('the evidence layer is degraded (DDInter unavailable)');
  const trustFailure = trustReasons.length > 0;

  const rawStatus = String(data.status ?? data.overall_status ?? '')
    .trim()
    .toUpperCase();
  const statusKnown =
    rawStatus === 'ACTION_REQUIRED' ||
    rawStatus === 'NO_NEW_ALERTS_ASSESSED' ||
    rawStatus === 'UNASSESSED' ||
    rawStatus === 'UNASSESSED_PRESENT';

  const degraded =
    Boolean(data.degraded) ||
    source !== 'backend_engine' ||
    trustFailure ||
    !statusKnown;

  // Counts are only "computed" for a trusted live-engine result that
  // explicitly says so; never inferred from a missing flag.
  const countsAreComputed =
    !trustFailure &&
    source === 'backend_engine' &&
    data.counts_are_computed === true;

  const newAlertCardCount = asNum(data.new_alert_card_count);
  const baselineVisibleCardCount = asNum(data.baseline_visible_card_count);
  const staticAlertCount = countsAreComputed
    ? asNum(data.static_alert_count)
    : null;

  const status =
    trustFailure || !statusKnown
      ? 'UNASSESSED'
      : rawStatus === 'UNASSESSED_PRESENT'
      ? 'UNASSESSED'
      : rawStatus === 'NO_NEW_ALERTS_ASSESSED' &&
        (degraded || unassessed.length > 0)
      ? 'UNASSESSED'
      : rawStatus;

  const degradedWarning =
    (data.degraded_warning ? asStr(data.degraded_warning) : null) ||
    (degraded
      ? `Incomplete check: ${
          trustReasons.length
            ? trustReasons.join('; ')
            : source === 'offline_demo_fallback'
            ? 'the live engine was unreachable (offline demo fallback)'
            : source === 'backend_fallback'
            ? 'the backend returned a degraded fallback result'
            : !statusKnown
            ? 'the overall status is missing or unrecognised'
            : 'the result is marked degraded'
        }. Absence of a warning here is not proof that a combination is safe.`
      : null);

  // Drive escalation visuals from actual delta/severity/lab/duplication signals —
  // NOT raw top-level status === "ACTION_REQUIRED" (baseline returns ACTION_REQUIRED
  // because of never-collapsed baseline pairs).
  const hasNewOrMajorCard = groupedCards.some(
    (c) =>
      c.deltaStatus === 'new_delta' ||
      c.deltaStatus === 'lab_drift' ||
      c.severity === 'major'
  );
  const hasActiveEscalation = Boolean(
    (newAlertCardCount !== null && newAlertCardCount > 0) ||
      hasNewOrMajorCard ||
      labAlerts.length > 0 ||
      duplicationAlerts.length > 0
  );

  return {
    status,
    source,
    countsAreComputed,
    degraded,
    evidenceStatus,
    degradedWarning,
    evaluatedInMs: asNum(data.evaluated_in_ms),
    staticAlertCount,
    staticCountsByLevel:
      countsAreComputed && countsByLevelRaw
        ? {
          major: asNum(countsByLevelRaw.major) ?? 0,
          moderate: asNum(countsByLevelRaw.moderate) ?? 0,
          minor: asNum(countsByLevelRaw.minor) ?? 0,
        }
      : null,
    newAlertCardCount,
    baselineVisibleCardCount,
    collapsedBaselineCount: Array.isArray(data.collapsed_baseline)
      ? data.collapsed_baseline.length
      : 0,
    groupedCards,
    labAlerts,
    duplicationAlerts,
    unassessed,
    missingLabsForCollapse,
    labGateReasons,
    salts,
    ddinterAvailable,
    disclaimer:
      asStr(data.disclaimer) ||
      'Clinician/pharmacist decision support for a synthetic demo case only. Not a substitute for clinical judgment.',
    hasActiveEscalation,
    baselineSummary: data.baseline_summary ? asStr(data.baseline_summary) : null,
  };
}

/**
 * Single source of truth for rendered action cards — deduplicates lab_alerts and
 * duplication_alerts already folded into grouped_cards by evaluate_regimen().
 */
export function getDisplayCards(evaluation: NormalizedEvaluation): NormalizedCard[] {
  const hasGroupedLabDrift = evaluation.groupedCards.some((c) => c.syndrome === 'lab_drift');
  const groupedIds = new Set(evaluation.groupedCards.map((c) => c.id));
  const groupedDupSalts = new Set(
    evaluation.groupedCards
      .filter((c) => c.syndrome === 'duplication')
      .flatMap((c) => c.salts)
  );
  const distinctDupAlerts = evaluation.duplicationAlerts.filter((d) => {
    if (groupedIds.has(d.id)) return false;
    if (d.salts.length > 0 && d.salts.every((s) => groupedDupSalts.has(s))) return false;
    return true;
  });
  return [
    ...evaluation.groupedCards,
    ...(hasGroupedLabDrift ? [] : evaluation.labAlerts),
    ...distinctDupAlerts,
  ];
}

/** Human label for an evaluation source, shared by cards / care-link / PDF. */
export function getEvaluationSourceLabel(
  evaluation: NormalizedEvaluation | null | undefined
): string {
  if (!evaluation) return 'No evaluation available (UNASSESSED)';
  if (evaluation.source === 'backend_engine') return 'Live backend engine';
  if (evaluation.source === 'backend_fallback')
    return 'Backend fallback (degraded)';
  if (evaluation.source === 'offline_demo_fallback')
    return 'Offline demo fallback — live engine unreachable';
  return 'Unknown source (UNASSESSED)';
}

export interface EvaluationCompleteness {
  /**
   * True when the check itself is incomplete: degraded, non-engine or
   * unknown source, DDInter unconfirmed, unknown/degraded evidence,
   * unassessed items, missing labs, UNASSESSED/unknown status, or stale.
   * Skin-applied (topical) notices alone do not set this — they are
   * reported separately — but they do block `isAssessedClear`.
   */
  isIncomplete: boolean;
  /**
   * True only for a complete live-engine check with no alert cards, no
   * topical notices and no staleness. This is the ONLY state that may be
   * shown as a green "no new conflicts" result.
   */
  isAssessedClear: boolean;
  /** Every reason the result is incomplete / not assessed-clear. */
  reasons: string[];
}

/**
 * Single shared incomplete/assessed-clear logic for ActionCardList,
 * care-link and the PDF export, so the three can never disagree.
 * `reasons` is guaranteed non-empty whenever the result is incomplete or
 * an empty result is not assessed-clear.
 */
export function getEvaluationCompleteness(
  evaluation: NormalizedEvaluation | null | undefined,
  options?: { topicalCount?: number; stale?: boolean }
): EvaluationCompleteness {
  const topicalCount = options?.topicalCount ?? 0;
  const stale = Boolean(options?.stale);
  if (!evaluation) {
    return {
      isIncomplete: true,
      isAssessedClear: false,
      reasons: ['no evaluation is available'],
    };
  }

  const reasons: string[] = [];
  if (stale)
    reasons.push(
      'this summary was exported while a re-check was loading or had failed (stale/offline)'
    );
  if (evaluation.source === 'unknown')
    reasons.push('the result source is missing or unrecognised');
  else if (evaluation.source === 'offline_demo_fallback')
    reasons.push('the live engine was unreachable (offline demo fallback)');
  else if (evaluation.source === 'backend_fallback')
    reasons.push('the backend returned a degraded fallback result');
  else if (
    evaluation.degraded &&
    evaluation.ddinterAvailable === true &&
    evaluation.evidenceStatus === 'FULL'
  )
    reasons.push('the result is marked degraded');
  if (
    evaluation.source === 'backend_engine' &&
    evaluation.ddinterAvailable !== true
  )
    reasons.push('DDInter availability was not confirmed');
  if (evaluation.evidenceStatus === 'UNKNOWN')
    reasons.push('the evidence status is missing or unrecognised');
  else if (
    evaluation.source === 'backend_engine' &&
    evaluation.evidenceStatus !== 'FULL'
  )
    reasons.push(`the evidence status is ${evaluation.evidenceStatus}`);
  if (evaluation.unassessed.length > 0)
    reasons.push(
      `${evaluation.unassessed.length} item${
        evaluation.unassessed.length === 1 ? '' : 's'
      } could not be checked (UNASSESSED)`
    );
  if (evaluation.missingLabsForCollapse.length > 0)
    reasons.push(
      `lab values are missing (${evaluation.missingLabsForCollapse.join(', ')})`
    );
  const displayCardCount = getDisplayCards(evaluation).length;
  if (evaluation.status === 'UNASSESSED')
    reasons.push('the overall status is UNASSESSED');
  else if (
    evaluation.status !== 'ACTION_REQUIRED' &&
    evaluation.status !== 'NO_NEW_ALERTS_ASSESSED'
  )
    reasons.push(
      `the overall status is ${evaluation.status || 'unknown'}`
    );
  else if (
    evaluation.status === 'NO_NEW_ALERTS_ASSESSED' &&
    displayCardCount > 0
  )
    reasons.push('the status says no new alerts but alert cards are present');
  else if (evaluation.status === 'ACTION_REQUIRED' && displayCardCount === 0)
    reasons.push(
      'the overall status is ACTION_REQUIRED but no alert cards were shown'
    );

  const isIncomplete = reasons.length > 0;

  if (topicalCount > 0)
    reasons.push(
      `${topicalCount} skin-applied item${
        topicalCount === 1 ? '' : 's'
      } ${topicalCount === 1 ? 'was' : 'were'} not checked for systemic interactions (UNASSESSED)`
    );

  const isAssessedClear =
    !isIncomplete &&
    topicalCount === 0 &&
    !stale &&
    displayCardCount === 0 &&
    evaluation.status === 'NO_NEW_ALERTS_ASSESSED' &&
    evaluation.source === 'backend_engine' &&
    !evaluation.degraded &&
    evaluation.ddinterAvailable === true &&
    evaluation.evidenceStatus === 'FULL' &&
    evaluation.unassessed.length === 0 &&
    evaluation.missingLabsForCollapse.length === 0;

  if (!isAssessedClear && displayCardCount === 0 && reasons.length === 0)
    reasons.push('this check did not return an assessed-clear result');

  return { isIncomplete, isAssessedClear, reasons };
}

/**
 * Count active displayed cards without double-counting grouped lab/duplication alerts.
 */
export function getActiveEscalationCount(evaluation: NormalizedEvaluation): number {
  return getDisplayCards(evaluation).filter((c) => c.deltaStatus !== 'baseline_visible').length;
}

/**
 * Separate new drug-level conflicts (new_delta cards / delta duplication alerts)
 * from lab-drift alerts so Care Link never blames an unrelated added strip for an
 * existing abnormal lab value.
 */
export function getCareLinkAlertState(evaluation: NormalizedEvaluation): {
  hasNewDrugConflict: boolean;
  hasLabDriftAlert: boolean;
} {
  const displayCards = getDisplayCards(evaluation);
  const hasNewDrugConflict =
    displayCards.some(
      (c) =>
        c.deltaStatus === 'new_delta' &&
        c.sourceKind !== 'lab' &&
        c.syndrome !== 'lab_drift' &&
        c.isDelta !== false
    ) || evaluation.duplicationAlerts.some((d) => d.isDelta === true);
  const hasLabDriftAlert =
    evaluation.labAlerts.length > 0 ||
    displayCards.some(
      (c) =>
        c.sourceKind === 'lab' ||
        c.syndrome === 'lab_drift' ||
        c.deltaStatus === 'lab_drift'
    );
  return { hasNewDrugConflict, hasLabDriftAlert };
}

/**
 * Parse errors from api_ocr ({status, detail}), api_v2 413/422 ({detail: string | list}),
 * and generic FastAPI HTTP errors without echoing submitted PHI values.
 */
export function parseApiError(status: number, body: unknown): ParsedApiError {
  if (body && typeof body === 'object') {
    const rec = body as Record<string, unknown>;
    const code = typeof rec.status === 'string' ? rec.status : `HTTP_${status}`;
    if (typeof rec.detail === 'string' && rec.detail.trim()) {
      return { status, code, message: scrubLadip(rec.detail.trim()) };
    }
    if (Array.isArray(rec.detail) && rec.detail.length > 0) {
      const messages = rec.detail
        .map((err) => {
          if (!err || typeof err !== 'object') return null;
          const e = err as Record<string, unknown>;
          const loc = Array.isArray(e.loc) ? e.loc.filter((p) => p !== 'body').join('.') : '';
          const msg = typeof e.msg === 'string' ? e.msg : 'invalid value';
          return loc ? `${loc}: ${msg}` : msg;
        })
        .filter((x): x is string => Boolean(x));
      if (messages.length > 0) {
        return { status, code, message: scrubLadip(messages.join('; ')) };
      }
    }
  }
  if (status === 413) {
    return { status, code: 'PAYLOAD_TOO_LARGE', message: 'Request or image exceeds server size limit.' };
  }
  if (status === 422) {
    return { status, code: 'VALIDATION_ERROR', message: 'Request rejected by server validation. Check drug names and lab ranges.' };
  }
  return { status, code: `HTTP_${status}`, message: `Server returned status ${status}.` };
}

/**
 * Merge live /api/v1/health and /api/v1/demo/scan-health payloads honestly.
 */
export function normalizeHealth(healthBody: unknown, scanHealthBody: unknown): NormalizedHealth {
  const h = (healthBody && typeof healthBody === 'object' ? healthBody : null) as Record<
    string,
    unknown
  > | null;
  const s = (scanHealthBody && typeof scanHealthBody === 'object'
    ? scanHealthBody
    : null) as Record<string, unknown> | null;

  if (!h && !s) {
    return {
      reachable: false,
      status: 'offline',
      ddinterLoaded: false,
      ddinterUniquePairs: null,
      ddinterRows: null,
      engineVersion: null,
      warmupStatus: null,
      ocrStatus: 'unknown',
      ocrAvailable: null,
      matcherProvenance: null,
      lexiconLoaded: false,
      lexiconCount: null,
      disclaimer: 'Live checker unreachable — using basic built-in checks only.',
    };
  }

  const components = (h?.components && typeof h.components === 'object'
    ? h.components
    : {}) as Record<string, unknown>;
  const ddinter = (components.ddinter && typeof components.ddinter === 'object'
    ? components.ddinter
    : {}) as Record<string, unknown>;

  const ddinterLoaded = Boolean(ddinter.loaded);
  const rawHealthStatus = String(h?.status ?? 'degraded').toLowerCase();
  const status: NormalizedHealth['status'] =
    rawHealthStatus === 'healthy' && ddinterLoaded
      ? 'ready'
      : h
      ? 'degraded'
      : 'unavailable';

  const rawWarmup = typeof s?.warmup_status === 'string' ? s.warmup_status.toLowerCase() : null;
  const rawOcrStatus = typeof s?.status === 'string' ? s.status.toLowerCase() : 'unknown';
  const ocrStatus: NormalizedHealth['ocrStatus'] =
    rawOcrStatus === 'unavailable'
      ? 'unavailable'
      : rawWarmup === 'disabled'
      ? 'disabled'
      : rawOcrStatus === 'ready' ||
        rawOcrStatus === 'warming' ||
        rawOcrStatus === 'degraded'
      ? rawOcrStatus
      : 'unknown';

  const ocrAvailable =
    typeof s?.ocr_available === 'boolean' ? s.ocr_available : null;

  return {
    reachable: true,
    status,
    ddinterLoaded,
    ddinterUniquePairs: asNum(ddinter.unique_pairs),
    ddinterRows: asNum(ddinter.rows),
    engineVersion: typeof h?.engine_version === 'string' ? scrubLadip(h.engine_version) : null,
    warmupStatus: rawWarmup,
    ocrStatus,
    ocrAvailable,
    matcherProvenance: typeof s?.matcher_provenance === 'string' ? s.matcher_provenance : null,
    lexiconLoaded: Boolean(s?.lexicon_loaded),
    lexiconCount: asNum(s?.lexicon_count),
    disclaimer:
      asStr(h?.disclaimer ?? s?.disclaimer) ||
      'For guidance only. Always confirm medicine changes with your doctor or pharmacist.',
  };
}

/**
 * Scan health is advisory: only block capture when OCR is truly unavailable.
 * Never block for checking, unknown, warming, degraded, or offline states.
 */
export function isScannerBlocked(health: NormalizedHealth | null | undefined): boolean {
  if (!health) return false;
  return health.ocrStatus === 'unavailable' || health.ocrAvailable === false;
}

// ---------------------------------------------------------------------------
// Offline Demo Fallback (runs ONLY when backend is unreachable; honest flags)
// ---------------------------------------------------------------------------
const BRAND_MAP = seedData.brands as Record<
  string,
  { salts: Array<{ inn: string; dose_mg?: number | null; classes?: string[] }> }
>;
const KNOWN_SALTS_MAP = seedData.known_salts as Record<
  string,
  { atc?: string | null; classes?: string[] }
>;
const AYUSH_SET = new Set(
  ((seedData.ayush_inputs || []) as string[]).map((a) => a.toLowerCase().replace(/[^a-z0-9]+/g, ''))
);

function normKey(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

interface OfflineSalt {
  name: string;
  dose_mg: number | null;
  classes: Set<string>;
  source_brand: string;
  origin: 'baseline' | 'addition';
}

function resolveOffline(names: string[], origin: 'baseline' | 'addition') {
  const salts: OfflineSalt[] = [];
  const unassessed: Array<{ input: string; origin: string; type: string; banner: string; detail: string }> = [];

  for (const name of names) {
    const key = normKey(name);
    if (AYUSH_SET.has(key)) {
      unassessed.push({
        input: name,
        origin,
        type: 'ayush_herbal',
        banner: 'Herbal / AYUSH product — ask your doctor',
        detail: 'Herbal and AYUSH products are not checked automatically. Ask your doctor or pharmacist.',
      });
      continue;
    }

    const overlayHit = lookupOverlayEntry(name);
    if (overlayHit && !overlayHit.systemic) {
      unassessed.push({
        input: name,
        origin,
        type: 'topical_not_systemic',
        banner: 'Applied on skin — kept separate from tablet checks',
        detail:
          overlayHit.note ||
          'Creams, gels, and sprays are applied on the skin rather than swallowed. Ask your pharmacist if unsure.',
      });
      continue;
    }

    const brandHit = Object.entries(BRAND_MAP).find(([b]) => normKey(b) === key);
    if (brandHit) {
      for (const s of brandHit[1].salts) {
        const inn = s.inn.toLowerCase();
        const extra = KNOWN_SALTS_MAP[inn]?.classes || [];
        salts.push({
          name: inn,
          dose_mg: typeof s.dose_mg === 'number' ? s.dose_mg : null,
          classes: new Set([...(s.classes || []), ...extra]),
          source_brand: name,
          origin,
        });
      }
      continue;
    }

    const saltKey = name.trim().toLowerCase();
    const canonicalSalt = saltKey === 'acetaminophen' ? 'paracetamol' : saltKey === 'acetylsalicylic acid' ? 'aspirin' : saltKey;
    if (KNOWN_SALTS_MAP[canonicalSalt]) {
      salts.push({
        name: canonicalSalt,
        dose_mg: null,
        classes: new Set(KNOWN_SALTS_MAP[canonicalSalt].classes || []),
        source_brand: name,
        origin,
      });
      continue;
    }

    unassessed.push({
      input: name,
      origin,
      type: 'unknown_drug',
      banner: 'Could not check this medicine offline',
      detail: 'Not in the built-in offline list. Connect to the server or ask your doctor or pharmacist.',
    });
  }

  return { salts, unassessed };
}

/**
 * Honest offline rule fallback mirroring sameeksha's _fallback_evaluate + 3 eGFR<30 lab rules.
 * ALWAYS sets source = "offline_demo_fallback", counts_are_computed = false, static_alert_count = null.
 */
export function buildOfflineFallbackEvaluation(
  baseline: string[],
  additions: string[],
  labs: ApiLabs,
  baselineReviewed: boolean
): NormalizedEvaluation {
  const b = resolveOffline(baseline, 'baseline');
  const a = resolveOffline(additions, 'addition');
  const allSalts = [...b.salts, ...a.salts];
  const unassessed = [...b.unassessed, ...a.unassessed];
  const names = new Set(allSalts.map((s) => s.name));
  const triggerSalts = baselineReviewed ? a.salts : allSalts;
  const hasClass = (set: OfflineSalt[], cls: string) => set.some((s) => s.classes.has(cls));

  const grouped: Record<string, unknown>[] = [];
  const labAlerts: Record<string, unknown>[] = [];
  const duplicationAlerts: Record<string, unknown>[] = [];

  const nsaidTriggered = triggerSalts.filter((s) => s.classes.has('nsaid'));
  const hasRaas = hasClass(allSalts, 'arb') || hasClass(allSalts, 'ace_inhibitor');
  const hasDiuretic = hasClass(allSalts, 'diuretic') || hasClass(allSalts, 'thiazide_diuretic');

  if (nsaidTriggered.length > 0 && hasRaas && hasDiuretic) {
    grouped.push({
      id: 'triple_whammy_aki',
      syndrome: 'triple_whammy_aki',
      title: 'Triple Whammy — acute kidney injury risk',
      severity: 'major',
      delta_status: 'new_delta',
      mechanism:
        'ARB/ACE inhibitor + diuretic + oral NSAID reduces renal perfusion from three directions.',
      safer_alternative_or_cap:
        'For clinician review: consider avoiding oral NSAID; consider paracetamol within 2–3 g/day consideration cap (3 g/day older-adult default, 4 g/day absolute max) or topical analgesic for localised pain.',
      lab_to_order: 'Consider serum creatinine, potassium, and BP within ~3–7 days.',
      salts: Array.from(new Set(nsaidTriggered.map((s) => s.name))),
      provenance: [
        {
          type: 'MECHANISTIC_CLASS_RULE',
          detail: 'Basic built-in rule; full interaction database check requires server connection.',
        },
      ],
    });
  }

  if (nsaidTriggered.length > 0 && names.has('aspirin')) {
    const hasIbuprofen = nsaidTriggered.some((s) => s.name === 'ibuprofen');
    grouped.push({
      id: 'gi_bleed',
      syndrome: 'gi_bleed',
      title: 'GI bleed risk — aspirin + oral NSAID',
      severity: 'major',
      delta_status: 'new_delta',
      mechanism:
        'Low-dose aspirin plus oral NSAID increases upper-GI bleeding risk.' +
        (hasIbuprofen
          ? ' Ibuprofen can also interfere with aspirin cardioprotection; enteric-coated timing separation is unreliable.'
          : ''),
      safer_alternative_or_cap:
        'For clinician review: consider avoiding oral NSAID; if unavoidable, consider PPI gastroprotection and bleeding-risk review.',
      lab_to_order: 'Consider haemoglobin review if bleeding symptoms or high GI risk.',
      salts: Array.from(new Set(['aspirin', ...nsaidTriggered.map((s) => s.name)])),
      provenance: [
        {
          type: 'MECHANISTIC_CLASS_RULE',
          detail: 'Basic built-in rule; full interaction database check requires server connection.',
        },
      ],
    });
  }

  if (names.has('digoxin') && names.has('amiodarone')) {
    grouped.push({
      id: 'digoxin_toxicity',
      syndrome: 'digoxin_toxicity',
      title: 'Digoxin toxicity risk',
      severity: 'major',
      delta_status: 'baseline_never_collapsed',
      mechanism:
        'Amiodarone raises digoxin levels (P-glycoprotein inhibition / reduced clearance), risking toxicity.',
      safer_alternative_or_cap:
        'For clinician review: consider digoxin dose reduction and level monitoring per cardiology guidance.',
      lab_to_order: 'Consider digoxin level, potassium, creatinine/eGFR, and ECG.',
      salts: ['digoxin', 'amiodarone'],
      provenance: [
        {
          type: 'MECHANISTIC_CLASS_RULE',
          detail: 'Basic built-in rule; full interaction database check requires server connection.',
        },
      ],
    });
  }

  const paraSources = allSalts.filter((s) => s.name === 'paracetamol');
  const uniqueParaBrands = new Set(paraSources.map((s) => s.source_brand.toLowerCase()));
  if (uniqueParaBrands.size > 1) {
    const sumDose = paraSources.reduce((acc, s) => acc + (s.dose_mg ?? 0), 0);
    const isDelta = paraSources.some((s) => s.origin === 'addition');
    duplicationAlerts.push({
      id: 'duplication:paracetamol',
      syndrome: 'duplication',
      title: 'Hidden salt duplication — Paracetamol',
      severity: 'major',
      delta_status: isDelta || !baselineReviewed ? 'new_delta' : 'baseline_visible',
      is_delta: isDelta,
      mechanism:
        `Paracetamol appears in ${Array.from(uniqueParaBrands).join(' + ')}` +
        (sumDose > 0 ? ` (${sumDose} mg per co-administered dose)` : '') +
        '. Daily total depends on dosing frequency; apply a patient-specific total daily cap.',
      safer_alternative_or_cap:
        'Consolidate paracetamol sources within a 2–3 g/day consideration cap (3 g/day older-adult default, 4 g/day absolute max).',
      lab_to_order: 'Confirm total daily dosing frequency with patient/caregiver.',
      salts: ['paracetamol'],
      provenance: [
        {
          type: 'MECHANISTIC_CLASS_RULE',
          detail: 'Offline cumulative-salt duplication rule (frequency not supplied).',
        },
      ],
    });
  }

  const nsaidSalts = Array.from(new Set(allSalts.filter((s) => s.classes.has('nsaid')).map((s) => s.name)));
  if (nsaidSalts.length > 1) {
    const isDelta = allSalts.some((s) => s.classes.has('nsaid') && s.origin === 'addition');
    duplicationAlerts.push({
      id: 'duplication:multiple_nsaids',
      syndrome: 'duplication',
      title: 'Duplicate class therapy — multiple oral NSAIDs',
      severity: 'major',
      delta_status: isDelta || !baselineReviewed ? 'new_delta' : 'baseline_visible',
      is_delta: isDelta,
      mechanism: `Multiple oral NSAIDs (${nsaidSalts.join(' + ')}) add GI, renal, and cardiovascular risk without added analgesic benefit.`,
      safer_alternative_or_cap:
        'For clinician review: consider a single NSAID at the lowest dose/shortest duration, or non-NSAID analgesia.',
      lab_to_order: 'Consider creatinine, potassium, BP, and haemoglobin review.',
      salts: nsaidSalts,
      provenance: [
        {
          type: 'MECHANISTIC_CLASS_RULE',
          detail: 'Offline same-class duplication rule.',
        },
      ],
    });
  }

  const safeLabs = buildSafeLabs(labs);
  const missingLabs: string[] = [];
  if (safeLabs.egfr == null) missingLabs.push('egfr');
  if (safeLabs.potassium == null) missingLabs.push('potassium');
  if (hasClass(allSalts, 'anticoagulant') && safeLabs.inr == null) {
    missingLabs.push('inr (anticoagulant in regimen)');
  }

  if (safeLabs.egfr != null) {
    if (names.has('metformin') && safeLabs.egfr < 30) {
      const hasGlycomet = allSalts.some(
        (s) => s.name === 'metformin' && s.source_brand.toLowerCase().includes('glycomet')
      );
      const fdcNote = hasGlycomet
        ? ' Glycomet-GP is a fixed-dose combination: holding it also withdraws glimepiride (cannot be half-stopped), so replacement glycaemic therapy must be planned.'
        : '';
      labAlerts.push({
        id: 'lab_drift:metformin_egfr_red',
        syndrome: 'lab_drift',
        title: 'Metformin contraindicated at eGFR <30 (lactic acidosis risk)',
        severity: 'major',
        delta_status: 'lab_drift',
        mechanism: `eGFR ${safeLabs.egfr} mL/min is below 30.${fdcNote}`,
        safer_alternative_or_cap:
          'For clinician review: consider holding metformin-containing therapy and evaluating a renal-safer alternative (e.g. linagliptin) with glucose monitoring.',
        lab_to_order: 'Consider repeat eGFR, electrolytes, bicarbonate/lactate if unwell, and glucose review.',
        salts: hasGlycomet && names.has('glimepiride') ? ['metformin', 'glimepiride'] : ['metformin'],
        provenance: [{ type: 'LAB_RULE', detail: 'Offline renal threshold rule (<30 mL/min).' }],
      });
    } else if (names.has('metformin') && safeLabs.egfr < 45) {
      labAlerts.push({
        id: 'lab_drift:metformin_egfr_amber',
        syndrome: 'lab_drift',
        title: 'Metformin caution at eGFR 30–44 (amber zone)',
        severity: 'moderate',
        delta_status: 'lab_drift',
        mechanism: `eGFR ${safeLabs.egfr} mL/min: metformin needs dose review and closer monitoring.`,
        safer_alternative_or_cap: 'For clinician review: consider dose review and sick-day guidance.',
        lab_to_order: 'Consider more frequent creatinine/eGFR monitoring.',
        salts: ['metformin'],
        provenance: [{ type: 'LAB_RULE', detail: 'Offline renal threshold rule (30–44 mL/min).' }],
      });
    }
    if (safeLabs.egfr < 30 && names.has('hydrochlorothiazide')) {
      labAlerts.push({
        id: 'lab_drift:hctz_low_egfr',
        syndrome: 'lab_drift',
        title: 'Thiazide efficacy likely reduced at eGFR <30 — review diuretic choice',
        severity: 'moderate',
        delta_status: 'lab_drift',
        mechanism: `eGFR ${safeLabs.egfr} mL/min: hydrochlorothiazide efficacy is likely reduced at eGFR <30.`,
        safer_alternative_or_cap: 'For clinician review: review diuretic choice, BP, potassium, and creatinine.',
        lab_to_order: 'Consider electrolytes, creatinine trend, and BP review.',
        salts: ['hydrochlorothiazide'],
        provenance: [{ type: 'LAB_RULE', detail: 'Offline renal threshold rule (<30 mL/min).' }],
      });
    }
    if (safeLabs.egfr < 30 && hasRaas) {
      const raasSalts = Array.from(
        new Set(
          allSalts
            .filter((s) => s.classes.has('arb') || s.classes.has('ace_inhibitor'))
            .map((s) => s.name)
        )
      );
      labAlerts.push({
        id: 'lab_drift:arb_ace_review',
        syndrome: 'lab_drift',
        title: 'ARB/ACE inhibitor review at eGFR <30',
        severity: 'moderate',
        delta_status: 'lab_drift',
        mechanism: `eGFR ${safeLabs.egfr} mL/min: review ${raasSalts.join(', ')} for hyperkalaemia, hypotension, and AKI contribution.`,
        safer_alternative_or_cap: 'For clinician review: review continuation/dose with nephrology input where available.',
        lab_to_order: 'Consider potassium, creatinine trend, and BP.',
        salts: raasSalts,
        provenance: [{ type: 'LAB_RULE', detail: 'Offline renal threshold rule (<30 mL/min).' }],
      });
    }
  }

  unassessed.push({
    input: 'pairwise DDInter severity',
    origin: 'coverage',
    type: 'offline_fallback',
    banner: 'Limited offline check',
    detail: 'Server is unreachable — full interaction database could not be checked offline.',
  });

  return normalizeEvaluateResponse({
    source: 'offline_demo_fallback',
    counts_are_computed: false,
    degraded: true,
    evidence_status: 'DEGRADED_DDINTER_UNAVAILABLE',
    degraded_warning:
      'Live checker is unreachable — showing basic built-in checks only. Retry when connected for a full check.',
    status: grouped.length || labAlerts.length || duplicationAlerts.length ? 'ACTION_REQUIRED' : 'UNASSESSED',
    salts: allSalts.map((s) => ({
      name: s.name,
      dose_mg: s.dose_mg,
      source_brand: s.source_brand,
      origin: s.origin,
    })),
    static_alert_count: null,
    grouped_cards: grouped,
    lab_alerts: labAlerts,
    duplication_alerts: duplicationAlerts,
    unassessed,
    collapsed_baseline: [],
    evaluated_in_ms: null,
    provenance: {
      source: 'offline_demo_fallback',
      ddinter_available: false,
      missing_labs_for_collapse: missingLabs,
      lab_gate_reasons: missingLabs.length
        ? [`labs missing/stale: ${missingLabs.join(', ')} not supplied - collapse not applied`]
        : [],
    },
  });
}
