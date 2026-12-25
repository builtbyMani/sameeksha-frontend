/**
 * Pure PDF-export orchestration (no Expo imports) so the failure paths are
 * unit-testable. pdfExport.ts injects the real expo-print / expo-sharing /
 * expo-file-system implementations.
 *
 * Why this exists: the old path was printToFileAsync -> shareAsync with no
 * timeout, no file validation and no fallback. On device any native stall
 * or rejection left the button looking dead (spinner forever or silent
 * return to idle). Now every stage is bounded, the generated file is
 * verified, and any share failure falls back to the native print dialog
 * (which offers "Save as PDF" on Android/iOS) before giving up loudly.
 */

export interface PdfExportDeps {
  /** Render HTML to a PDF file; resolves with its file URI. */
  printToFile: (html: string) => Promise<{ uri: string }>;
  /** True when the generated file exists and is non-empty. */
  verifyFile: (uri: string) => boolean;
  isShareAvailable: () => Promise<boolean>;
  shareFile: (uri: string) => Promise<void>;
  /** Native print dialog fallback (Save as PDF / print). */
  printHtml: (html: string) => Promise<void>;
}

export type PdfExportOutcome =
  | { kind: 'shared'; uri: string }
  // Print dialog was shown. On Android printAsync resolves when the dialog
  // is displayed, not when the user saves/prints — so this is NOT proof a
  // PDF was saved; UI wording must stay conditional.
  | { kind: 'print_dialog'; uri: string | null }
  // User cancelled the print dialog (iOS rejects). Neutral, not an error.
  | { kind: 'print_cancelled'; uri: string | null };

export const PDF_STAGE_TIMEOUT_MS = 20_000;

export class PdfExportError extends Error {
  readonly stage: 'generate' | 'share' | 'print';
  constructor(stage: PdfExportError['stage'], message: string) {
    super(message);
    this.name = 'PdfExportError';
    this.stage = stage;
  }
}

function errorText(err: unknown): string {
  return err instanceof Error && err.message ? err.message : String(err);
}

/**
 * expo-print iOS rejects a user-cancelled print dialog with
 * "Printing did not complete" (completed=false) or
 * "Printer picker has been cancelled". That is a user choice, not a
 * failure — callers show a neutral message, never an error Alert.
 */
export function isPrintCancellation(err: unknown): boolean {
  const code =
    err && typeof err === 'object' && 'code' in err ? String((err as { code: unknown }).code) : '';
  return /cancel|did not complete/i.test(`${code} ${errorText(err)}`);
}

export async function withPdfTimeout<T>(
  promise: Promise<T>,
  stage: PdfExportError['stage'],
  timeoutMs: number = PDF_STAGE_TIMEOUT_MS
): Promise<T> {
  // timeoutMs <= 0 means no bound: interactive native dialogs (share sheet,
  // print preview) are user-paced, not hung — timing them out false-fails
  // a working flow and can stack a second dialog over the first.
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return promise;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new PdfExportError(
                stage,
                `PDF ${stage} timed out after ${Math.round(timeoutMs / 1000)} seconds.`
              )
            ),
          timeoutMs
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Generate -> verify -> share; on any share-stage failure, fall back to the
 * native print dialog. Throws PdfExportError with a user-readable message
 * only when every path failed — never resolves as a silent no-op.
 */
export async function runPdfExport(
  html: string,
  deps: PdfExportDeps,
  timeoutMs: number = PDF_STAGE_TIMEOUT_MS
): Promise<PdfExportOutcome> {
  if (!html || !html.trim()) {
    throw new PdfExportError('generate', 'Summary was empty, so no PDF could be created.');
  }

  let uri: string | null = null;
  let generateFailure: string | null = null;
  try {
    const result = await withPdfTimeout(deps.printToFile(html), 'generate', timeoutMs);
    uri = result?.uri?.trim() ? result.uri : null;
    if (!uri) {
      generateFailure = 'PDF generator returned no file.';
    } else if (!deps.verifyFile(uri)) {
      generateFailure = 'Generated PDF file was missing or empty.';
      uri = null;
    }
  } catch (err) {
    generateFailure = errorText(err);
  }

  if (uri) {
    try {
      const canShare = await withPdfTimeout(deps.isShareAvailable(), 'share', timeoutMs);
      if (!canShare) throw new Error('Sharing is not available on this device.');
      await deps.shareFile(uri); // user-paced sheet: no timeout
      return { kind: 'shared', uri };
    } catch (shareErr) {
      // Fall through to print dialog; remember why for the final message.
      generateFailure = `Share failed (${errorText(shareErr)}).`;
    }
  }

  try {
    await deps.printHtml(html); // user-paced dialog: no timeout
    return { kind: 'print_dialog', uri };
  } catch (printErr) {
    if (isPrintCancellation(printErr)) {
      return { kind: 'print_cancelled', uri };
    }
    throw new PdfExportError(
      'print',
      `Could not save the summary PDF. ${generateFailure ?? ''} Print fallback also failed (${errorText(
        printErr
      )}). Please try again.`.replace(/\s+/g, ' ')
    );
  }
}
