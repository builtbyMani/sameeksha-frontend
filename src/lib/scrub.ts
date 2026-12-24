const LADIP_PATTERN = /\bLADIP\b/gi;
const LADIP_ANY_PATTERN = /ladip/gi;

/**
 * Scrub every user-facing mention of "LADIP" so the app only ever renders "Sanjeevani".
 * Handles standalone words, hyphenated/prefixed tokens, and raw backend strings.
 */
export function scrubLadip(text: string | null | undefined): string {
  if (!text) return '';
  return text.replace(LADIP_PATTERN, 'Sanjeevani').replace(LADIP_ANY_PATTERN, 'Sanjeevani');
}

/**
 * Deeply scrub string values inside plain JSON-like objects without mutating inputs.
 */
export function scrubLadipDeep<T>(value: T): T {
  if (typeof value === 'string') return scrubLadip(value) as T;
  if (Array.isArray(value)) return value.map((item) => scrubLadipDeep(item)) as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = scrubLadipDeep(v);
    }
    return out as T;
  }
  return value;
}
