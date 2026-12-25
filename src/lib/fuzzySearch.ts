import seedData from '../data/seed.json';
import topBrandsData from '../data/topBrands.json';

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
    push({
      name: entry.brand,
      kind: 'overlay',
      salts: baseSalts,
      systemic: entry.systemic,
      verifyAlways: entry.verify_always,
      sourceLabel: 'ocr_curated_overlay',
      note: entry.note,
      searchKeys: Array.from(new Set(baseKeys)),
    });
    for (const variant of entry.variants || []) {
      const vSalts: SearchSalt[] = (variant.salts || []).map((s) => ({
        inn: s.inn,
        dose_mg: typeof s.dose_mg === 'number' ? s.dose_mg : null,
        note: s.note,
      }));
      const vKeys = [norm(variant.name), norm(entry.brand), ...vSalts.map((s) => norm(s.inn))];
      push({
        name: variant.name,
        kind: 'overlay',
        salts: vSalts,
        systemic: variant.systemic,
        verifyAlways: variant.verify_always,
        sourceLabel: 'ocr_curated_overlay',
        note: variant.note,
        searchKeys: Array.from(new Set(vKeys)),
      });
    }
  }

  // Top Indian brands (backend indian_fdc_map): Benadryl, Pan-D, Augmentin…
  // confirm_required brands must go through exact-variant confirmation.
  const topBrands = (topBrandsData.brands || {}) as Record<
    string,
    {
      salts: Array<{ inn: string; dose_mg?: number | null }>;
      aliases?: string[];
      confirm_required?: boolean;
      note?: string;
    }
  >;
  for (const [brand, entry] of Object.entries(topBrands)) {
    const salts: SearchSalt[] = (entry.salts || []).map((s) => ({
      inn: s.inn,
      dose_mg: typeof s.dose_mg === 'number' ? s.dose_mg : null,
    }));
    const keys = [norm(brand), ...(entry.aliases || []).map(norm)];
    for (const s of salts) keys.push(norm(s.inn));
    push({
      name: brand,
      kind: 'overlay',
      salts,
      systemic: true,
      verifyAlways: Boolean(entry.confirm_required),
      sourceLabel: 'indian_fdc_map',
      note: entry.note,
      searchKeys: Array.from(new Set(keys)),
    });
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

/**
 * Consonant skeleton: first letter + consonants/digits, doubles collapsed.
 * Vowel spelling varies a lot in typed medicine names ("citrizen" for
 * cetirizine — both skeleton to "ctrzn"), so skeleton equality is a
 * strong suggestion signal. Suggestions still require a confirm tap.
 */
export function consonantSkeleton(value: string): string {
  const n = norm(value);
  if (!n) return '';
  let out = n[0];
  for (const ch of n.slice(1)) {
    if ('aeiou'.includes(ch)) continue;
    if (out[out.length - 1] === ch) continue;
    out += ch;
  }
  return out;
}

function scoreItem(item: SearchItem, qNorm: string): number {
  let best = 0;
  const qSkeleton = consonantSkeleton(qNorm);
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
    // Vowel-variant spelling ("citrizen" -> cetirizine): same consonant
    // skeleton, or one consonant off on a longer name.
    if (qSkeleton.length >= 4) {
      const kSkeleton = consonantSkeleton(key);
      if (kSkeleton === qSkeleton) best = Math.max(best, 82);
      else if (
        qSkeleton.length >= 5 &&
        Math.abs(kSkeleton.length - qSkeleton.length) <= 1 &&
        levenshtein(qSkeleton, kSkeleton) === 1
      ) {
        best = Math.max(best, 62);
      }
    }
  }
  if (best === 0) return 0;
  // The medicine whose NAME is exactly what was typed outranks a
  // combination brand that merely contains it ("cetirizine" must show
  // Cetirizine before Cheston Cold).
  if (norm(item.name) === qNorm) best += 12;
  // Same for vowel-variant spelling: the medicine whose NAME skeleton
  // matches ("citrizen" -> Cetirizine) outranks a combination brand
  // that merely contains it (Cheston Cold).
  else if (
    qSkeleton.length >= 4 &&
    consonantSkeleton(item.name) === qSkeleton
  )
    best += 12;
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
  const tokens = query
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3);
  const scored: Array<{ item: SearchItem; score: number }> = [];
  for (const item of INDEX) {
    let score = scoreItem(item, qNorm);
    // Garbled multi-word queries ("bennett railway" for Benadryl): score
    // each token, with a shared 3-letter onset bonus. Fuzzy hits are
    // suggestions only — selection still goes through confirmation.
    for (const tok of tokens) {
      score = Math.max(score, scoreItem(item, tok));
      if (score < 56) {
        for (const key of item.searchKeys) {
          if (key.startsWith(tok.slice(0, 3)) && levenshtein(tok, key) <= 3) {
            score = Math.max(score, 57);
          }
        }
      }
    }
    if (score >= 56) scored.push({ item, score });
  }
  scored.sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name));
  return scored.slice(0, limit).map((x) => x.item);
}

/**
 * Look up curated overlay metadata (e.g. Volini Gel -> systemic: false, verify_always: true).
 */
export function lookupOverlayEntry(name: string): SearchItem | null {
  const target = norm(name);
  if (!target) return null;
  for (const item of INDEX) {
    if (item.kind !== 'overlay') continue;
    if (norm(item.name) === target || item.searchKeys[0] === target) return item;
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

/**
 * Did-you-mean for a typed query: the top suggestion when what was typed
 * is not itself an exact known name. Confirm-required by contract —
 * callers must ask ("Did you mean X?") and only add on an explicit
 * confirm tap; a fuzzy hit is never auto-added, and unmapped typed text
 * is never silently added either.
 */
export function getDidYouMean(
  query: string,
  results: SearchItem[]
): SearchItem | null {
  const qNorm = norm(query);
  if (!qNorm || results.length === 0) return null;
  const exact = results.some(
    (item) => norm(item.name) === qNorm || item.searchKeys.includes(qNorm)
  );
  if (exact) return null;
  return results[0];
}

/** True when the typed text is exactly a known medicine name/key. */
export function isExactSearchMatch(query: string, results: SearchItem[]): boolean {
  const qNorm = norm(query);
  if (!qNorm) return false;
  return results.some(
    (item) => norm(item.name) === qNorm || item.searchKeys.includes(qNorm)
  );
}
