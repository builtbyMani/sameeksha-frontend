import seedData from '../data/seed.json';

export type SearchKind = 'brand' | 'overlay' | 'salt' | 'ayush';

export interface SearchSalt {
  inn: string;
  dose_mg: number | null;
  note?: string;
}

export interface SearchItem {
  name: string;
  kind: SearchKind;
  salts: SearchSalt[];
  systemic: boolean;
  verifyAlways: boolean;
  sourceLabel: string;
  note?: string;
  searchKeys: string[];
}

interface SeedBrandEntry {
  note?: string;
  salts: Array<{ inn: string; usan?: string; dose_mg?: number | null }>;
}

interface SeedOverlaySalt {
  inn: string;
  dose_mg?: number | null;
  note?: string;
}

interface SeedOverlayVariant {
  name: string;
  form?: string;
  systemic: boolean;
  verify_always: boolean;
  salts: SeedOverlaySalt[] | null;
  note?: string;
}

interface SeedOverlayEntry {
  brand: string;
  aliases?: string[];
  form?: string;
  systemic: boolean;
  verify_always: boolean;
  salts: SeedOverlaySalt[] | null;
  note?: string;
  variants?: SeedOverlayVariant[];
}

function norm(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  const curr = new Array<number>(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

const OVERLAY_ALIAS_MAP = new Map<string, SearchItem>();

function buildIndex(): SearchItem[] {
  const items: SearchItem[] = [];
  const seen = new Set<string>();
  const brands = (seedData.brands || {}) as Record<string, SeedBrandEntry>;
  const overlay = (seedData.ocr_curated_overlay || []) as SeedOverlayEntry[];
  const knownSalts = (seedData.known_salts || {}) as Record<string, { atc?: string | null; classes?: string[] }>;
  const ayush = (seedData.ayush_inputs || []) as string[];
  const bridge = (seedData.inn_usan_bridge || {}) as Record<string, string>;

  const push = (item: SearchItem) => {
    const k = `${item.kind}:${norm(item.name)}`;
    if (seen.has(k)) return;
    seen.add(k);
    items.push(item);
  };

  for (const [brand, entry] of Object.entries(brands)) {
    const salts: SearchSalt[] = (entry.salts || []).map((s) => ({
      inn: s.inn,
      dose_mg: typeof s.dose_mg === 'number' ? s.dose_mg : null,
    }));
    const keys = [norm(brand)];
    for (const s of entry.salts || []) {
      keys.push(norm(s.inn));
      if (s.usan) keys.push(norm(s.usan));
      if (bridge[s.inn]) keys.push(norm(bridge[s.inn]));
    }
    push({
      name: brand,
      kind: 'brand',
      salts,
      systemic: true,
      verifyAlways: false,
      sourceLabel: 'demo_fdc_seed',
      note: entry.note,
      searchKeys: Array.from(new Set(keys)),
    });
  }

  for (const entry of overlay) {
    const baseSalts: SearchSalt[] = (entry.salts || []).map((s) => ({
      inn: s.inn,
      dose_mg: typeof s.dose_mg === 'number' ? s.dose_mg : null,
      note: s.note,
    }));
    const aliases = entry.aliases || [];
    const baseKeys = [norm(entry.brand), ...aliases.map(norm)];
    for (const s of baseSalts) baseKeys.push(norm(s.inn));
    const baseItem: SearchItem = {
      name: entry.brand,
      kind: 'overlay',
      salts: baseSalts,
      systemic: entry.systemic,
      verifyAlways: entry.verify_always,
      sourceLabel: 'ocr_curated_overlay',
      note: entry.note,
      searchKeys: Array.from(new Set(baseKeys)),
    };
    push(baseItem);
    OVERLAY_ALIAS_MAP.set(norm(entry.brand), baseItem);
    for (const alias of aliases) {
      const ak = norm(alias);
      if (ak && !OVERLAY_ALIAS_MAP.has(ak)) OVERLAY_ALIAS_MAP.set(ak, baseItem);
    }
    for (const variant of entry.variants || []) {
      const vSalts: SearchSalt[] = (variant.salts || []).map((s) => ({
        inn: s.inn,
        dose_mg: typeof s.dose_mg === 'number' ? s.dose_mg : null,
        note: s.note,
      }));
      const vKeys = [norm(variant.name), norm(entry.brand), ...vSalts.map((s) => norm(s.inn))];
      const variantItem: SearchItem = {
        name: variant.name,
        kind: 'overlay',
        salts: vSalts,
        systemic: variant.systemic,
        verifyAlways: variant.verify_always,
        sourceLabel: 'ocr_curated_overlay',
        note: variant.note,
        searchKeys: Array.from(new Set(vKeys)),
      };
      push(variantItem);
      OVERLAY_ALIAS_MAP.set(norm(variant.name), variantItem);
    }
  }

  for (const salt of Object.keys(knownSalts)) {
    const keys = [norm(salt)];
    if (bridge[salt]) keys.push(norm(bridge[salt]));
    push({
      name: salt.charAt(0).toUpperCase() + salt.slice(1),
      kind: 'salt',
      salts: [{ inn: salt, dose_mg: null }],
      systemic: true,
      verifyAlways: false,
      sourceLabel: 'known_salts',
      searchKeys: Array.from(new Set(keys)),
    });
  }

  for (const herb of ayush) {
    push({
      name: herb.charAt(0).toUpperCase() + herb.slice(1),
      kind: 'ayush',
      salts: [],
      systemic: true,
      verifyAlways: false,
      sourceLabel: 'ayush_unassessed',
      note: 'AYUSH/herbal input — explicitly UNASSESSED (never resolves to an allopathic salt).',
      searchKeys: [norm(herb)],
    });
  }

  return items;
}

const INDEX = buildIndex();

function scoreItem(item: SearchItem, qNorm: string): number {
  let best = 0;
  for (const key of item.searchKeys) {
    if (!key) continue;
    if (key === qNorm) best = Math.max(best, 100);
    else if (key.startsWith(qNorm)) best = Math.max(best, 88);
    else if (key.includes(qNorm)) best = Math.max(best, 72);
    else if (qNorm.length >= 4 && Math.abs(key.length - qNorm.length) <= 2) {
      const dist = levenshtein(qNorm, key);
      if (dist === 1) best = Math.max(best, 66);
      else if (dist === 2 && qNorm.length >= 6) best = Math.max(best, 56);
    }
  }
  if (best === 0) return 0;
  // Prefer committed brand/overlay matches over raw salt rows on ties.
  if (item.kind === 'brand') best += 4;
  else if (item.kind === 'overlay') best += 2;
  return best;
}

/**
 * Local fuzzy search over exact committed sameeksha seed data.
 */
export function fuzzySearchSeed(query: string, limit = 8): SearchItem[] {
  const qNorm = norm(query);
  if (!qNorm) return [];
  const scored: Array<{ item: SearchItem; score: number }> = [];
  for (const item of INDEX) {
    const score = scoreItem(item, qNorm);
    if (score >= 56) scored.push({ item, score });
  }
  scored.sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name));
  return scored.slice(0, limit).map((x) => x.item);
}

/**
 * Look up curated overlay metadata (e.g. Volini Gel -> systemic: false, verify_always: true).
 * Matches exact brand names, variant names, and curated aliases (excludes raw salt INNs).
 */
export function lookupOverlayEntry(name: string): SearchItem | null {
  const target = norm(name);
  if (!target) return null;
  const direct = OVERLAY_ALIAS_MAP.get(target);
  if (direct) return direct;
  // Fall back to explicit searchKeys match excluding single-ingredient salt keys when possible.
  for (const item of INDEX) {
    if (item.kind !== 'overlay') continue;
    const saltKeys = new Set(item.salts.map((s) => norm(s.inn)));
    if (item.searchKeys.some((k) => k === target && !saltKeys.has(k))) return item;
  }
  return null;
}

export function formatSaltsSummary(salts: SearchSalt[]): string {
  if (!salts.length) return 'No verified salts listed — verify pack';
  return salts
    .map((s) => (s.dose_mg != null ? `${s.inn} ${s.dose_mg} mg` : s.inn))
    .join(' + ');
}

export const SEED_META = {
  sourceCommit: seedData.source_commit,
  brandCount: Object.keys(seedData.brands || {}).length,
  overlayCount: (seedData.ocr_curated_overlay || []).length,
  knownSaltCount: Object.keys(seedData.known_salts || {}).length,
  ayushCount: (seedData.ayush_inputs || []).length,
} as const;
