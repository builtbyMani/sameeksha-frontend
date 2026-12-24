export interface PhiCheckResult {
  hasPhi: boolean;
  reasons: string[];
}

// Indian mobile numbers (optional +91/0 prefix, separators), generic 10+ digit phones
const PHONE_RE = /(?:\+91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}\b|\b(?:\+?\d[\d\s()-]{8,}\d)\b/;
// Aadhaar: 12 digits grouped 4-4-4 or contiguous
const AADHAAR_RE = /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/;
// ABHA: 14 digits grouped 2-4-4-4 or @abdm / @sbx handle
const ABHA_RE = /\b\d{2}[\s-]?\d{4}[\s-]?\d{4}[\s-]?\d{4}\b|\b[a-z0-9._-]+@(?:abdm|sbx)\b/i;
// Honorific + name identifier (case-sensitive so "Diamicron MR tablet", "MS Contin", "miss dose" pass)
const HONORIFIC_NAME_RE = /\b(?:Mr|Mrs|Ms|Miss|Shri|Smt)\.?\s+[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?\b/;
// Explicit MRN / UHID identifiers
const MRN_RE = /\b(?:mrn|uhid|patient\s*id)\s*[:#-]?\s*[a-z0-9]{4,}\b/i;

export const PHI_BLOCK_MESSAGE =
  'Please do not enter names, phone numbers, or ID numbers.';

/**
 * Client-side guard before sending free-text Sandbox inputs to the public demo API.
 */
export function detectPhi(inputs: string | string[]): PhiCheckResult {
  const list = Array.isArray(inputs) ? inputs : [inputs];
  const reasons = new Set<string>();

  for (const raw of list) {
    const text = raw.trim();
    if (!text) continue;
    if (ABHA_RE.test(text)) reasons.add('ABHA ID');
    if (AADHAAR_RE.test(text)) reasons.add('Aadhaar number');
    if (PHONE_RE.test(text)) reasons.add('phone number');
    if (MRN_RE.test(text)) reasons.add('MRN/UHID identifier');
    if (HONORIFIC_NAME_RE.test(text)) reasons.add('patient name');
  }

  return {
    hasPhi: reasons.size > 0,
    reasons: Array.from(reasons),
  };
}
