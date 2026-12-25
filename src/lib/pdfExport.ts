import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { File } from 'expo-file-system';
import { runPdfExport, type PdfExportOutcome } from './pdfExportLogic';
import { RAMESH_BASELINE_MEDS, RAMESH_PATIENT } from '../data/ramesh';
import {
  dedupeSentences,
  getDisplayCards,
  type NormalizedCard,
  type NormalizedEvaluation,
} from './apiAdapter';
import { buildPatientView } from './patientView';
import { scrubLadip } from './scrub';

export interface PdfTopicalNotice {
  brand: string;
  note?: string;
}

export interface ReconciliationPdfParams {
  addedStrips: string[];
  topicalNotices?: PdfTopicalNotice[];
  egfr: number;
  potassium: number;
  evaluation: NormalizedEvaluation | null;
  stale?: boolean;
}

function esc(value: string): string {
  return scrubLadip(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderCardBlock(card: NormalizedCard): string {
  return `
    <div class="card">
      <div class="card-head">
        <span class="sev">${esc(card.severity.toUpperCase())}</span>
        <strong>${esc(card.title)}</strong>
      </div>
      ${(card.subAlerts ?? [])
        .filter((sub) => sub.pair.length > 0)
        .map(
          (sub) =>
            `<p><strong>${esc(sub.pair.join(' + '))}</strong> (${esc(sub.severity)})${sub.mechanism ? `: ${esc(dedupeSentences(sub.mechanism))}` : ''}</p>`
        )
        .join('')}
      <p>${esc(dedupeSentences(card.mechanism))}</p>
      <p><strong>Next step:</strong> ${esc(card.action)}</p>
      ${card.labToOrder ? `<p><strong>Suggested test:</strong> ${esc(card.labToOrder)}</p>` : ''}
    </div>
  `;
}

function formatBannerText(banner: string): string {
  const cleaned = scrubLadip(banner).trim();
  if (!cleaned) return '';
  if (cleaned === cleaned.toUpperCase() && cleaned.length > 6) {
    return cleaned.charAt(0).toUpperCase() + cleaned.slice(1).toLowerCase();
  }
  return cleaned;
}

export function buildReconciliationHtml(params: ReconciliationPdfParams): string {
  const { addedStrips, topicalNotices = [], egfr, potassium, evaluation, stale } = params;
  const allCards = evaluation ? getDisplayCards(evaluation) : [];
  const missingLabs = evaluation?.missingLabsForCollapse || [];
  const patientView = evaluation
    ? buildPatientView(evaluation, { topicalCount: topicalNotices.length })
    : null;
  const emptyLine =
    patientView?.state === 'no_problem'
      ? 'No problem found in the pairs we could check. Still confirm any new medicine with your doctor or pharmacist.'
      : missingLabs.length > 0
      ? `Some lab values are missing (${esc(missingLabs.join(', '))}). Please ask your doctor to review.`
      : 'Could not check fully — please ask your doctor or pharmacist. This is not an all-clear.';
  const unassessed = (evaluation?.unassessed || []).filter(
    (u) => u.type !== 'topical_not_systemic'
  );
  // A doctor reading only the PDF must be able to tell the check was
  // degraded/incomplete — stamp it even when no evalError/stale flag is set.
  const degradedStamp =
    evaluation &&
    (evaluation.degraded ||
      evaluation.degradedWarning ||
      evaluation.source !== 'backend_engine')
      ? `<div class="disc"><strong>INCOMPLETE / DEGRADED CHECK</strong> — ${esc(
          evaluation.degradedWarning ||
            'the live checker did not complete a full check for this summary.'
        )} (Source: ${esc(evaluation.source)}.) Absence of a warning below is not proof that a combination is safe — please review with your doctor or pharmacist.</div>`
      : '';
  const dateStr = new Date().toISOString().slice(0, 10);

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<style>
  body { font-family: -apple-system, Helvetica, Arial, sans-serif; color: #111827; font-size: 12px; line-height: 1.5; margin: 28px; }
  h1 { font-size: 18px; margin: 0 0 4px 0; }
  .sub { font-size: 11px; color: #475569; margin-bottom: 16px; border-bottom: 1px solid #111827; padding-bottom: 10px; }
  h2 { font-size: 13px; margin: 16px 0 6px 0; border-bottom: 1px solid #e2e8f0; padding-bottom: 4px; }
  table { width: 100%; border-collapse: collapse; margin-top: 6px; }
  th, td { border: 1px solid #cbd5e1; padding: 7px 8px; text-align: left; }
  th { background: #f8fafc; }
  .card { border: 1px solid #cbd5e1; border-left: 4px solid #111827; padding: 10px; margin-bottom: 10px; border-radius: 6px; }
  .card-head { margin-bottom: 4px; }
  .sev { font-weight: bold; font-size: 10px; letter-spacing: 0.05em; margin-right: 6px; }
  .sign { margin-top: 26px; display: flex; justify-content: space-between; gap: 24px; }
  .sig-box { border-top: 1px solid #111827; padding-top: 6px; width: 46%; font-size: 11px; color: #475569; }
  .disc { margin-top: 20px; background: #f8fafc; border: 1px solid #e2e8f0; padding: 8px 10px; font-size: 10.5px; color: #475569; border-radius: 6px; }
</style>
</head>
<body>
  <h1>Sameeksha — Medicine Check Summary</h1>
  <div class="sub">
    Date: ${esc(dateStr)} · Patient: ${esc(RAMESH_PATIENT.displayName)} (${esc(RAMESH_PATIENT.ageLabel)})<br/>
    Kidney test (eGFR): ${egfr} · Potassium: ${potassium}
  </div>

  ${stale ? '<div class="disc"><strong>STALE/OFFLINE</strong> — exported while a re-check had failed; findings may not match the current list.</div>' : ''}

  ${degradedStamp}

  ${
    patientView
      ? `<div class="disc"><strong>${esc(patientView.emoji)} ${esc(patientView.headline)}</strong><br/>${esc(patientView.patientLine)}${patientView.gapsLine ? `<br/>${esc(patientView.gapsLine)}` : ''}</div>`
      : ''
  }

  <h2>Regular Medicines (${RAMESH_BASELINE_MEDS.length})</h2>
  <table>
    <thead><tr><th>Medicine</th><th>Ingredients</th><th>Used for</th></tr></thead>
    <tbody>
      ${RAMESH_BASELINE_MEDS.map(
        (m) => `<tr><td><strong>${esc(m.brand)}</strong></td><td>${esc(m.composition)}</td><td>${esc(m.tag)}</td></tr>`
      ).join('')}
    </tbody>
  </table>

  <h2>New Medicines Checked (${addedStrips.length})</h2>
  <p>${addedStrips.length ? addedStrips.map(esc).join(', ') : 'None added.'}</p>

  ${
    topicalNotices.length
      ? `<h2>Skin Creams / Gels (${topicalNotices.length})</h2>
         <ul>${topicalNotices
           .map(
             (t) =>
               `<li><strong>${esc(t.brand)}</strong>: ${esc(t.note || 'Applied on skin rather than swallowed.')}</li>`
           )
           .join('')}</ul>`
      : ''
  }

  <h2>Findings (${allCards.length})</h2>
  ${allCards.length ? allCards.map(renderCardBlock).join('') : `<p>${emptyLine}</p>`}

  ${
    unassessed.length
      ? `<h2>Could Not Check (${unassessed.length})</h2>
         <ul>${unassessed
           .map((u) => `<li><strong>${esc(u.input)}</strong>: ${esc(formatBannerText(u.banner))}</li>`)
           .join('')}</ul>`
      : ''
  }

  <div class="sign">
    <div class="sig-box">Doctor / Pharmacist Signature</div>
    <div class="sig-box">Notes / Date</div>
  </div>

  <div class="disc">
    For guidance only. Always review medicine changes with your doctor or pharmacist.
  </div>
</body>
</html>`;
}

/**
 * Builds the PDF, verifies the file, and opens the share sheet. Any native
 * stall/rejection is bounded by timeout and falls back to the native print
 * dialog (Save as PDF); only total failure throws, with a readable message.
 * Never a silent no-op.
 */
export async function exportReconciliationPdf(
  params: ReconciliationPdfParams
): Promise<PdfExportOutcome> {
  const html = buildReconciliationHtml(params);
  return runPdfExport(html, {
    printToFile: (h) => Print.printToFileAsync({ html: h }),
    verifyFile: (uri) => {
      try {
        const file = new File(uri);
        return file.exists && (file.size ?? 0) > 0;
      } catch {
        return false;
      }
    },
    isShareAvailable: () => Sharing.isAvailableAsync(),
    shareFile: (uri) =>
      Sharing.shareAsync(uri, {
        mimeType: 'application/pdf',
        dialogTitle: 'Save summary as PDF',
        UTI: 'com.adobe.pdf',
      }),
    printHtml: (h) => Print.printAsync({ html: h }),
  });
}
