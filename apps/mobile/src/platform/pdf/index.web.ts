import { newId } from '@citizenrun/shared';

import { toHex } from './digest';
import { pdfFileName } from './file-name';
import type {
  FillableForm,
  FormFillValues,
  PdfDocumentHandle,
  PdfFillOutcome,
  PdfModule,
  PdfOutputAction,
  PdfOutputOutcome,
} from './types';

// PM-pdf on the web (D-174, D-334, INV-11): the filled form lives only in a blob in memory, and the
// web never stores form details.

const FILL_FAILED: PdfFillOutcome = { kind: 'failed', code: 'pdf.fill_failed' };
const WRITE_FAILED: PdfFillOutcome = { kind: 'failed', code: 'pdf.write_failed' };

const documents = new Map<string, { url: string; fileName: string }>();

async function download(url: string): Promise<Uint8Array<ArrayBuffer> | null> {
  try {
    const res = await fetch(url, { method: 'GET', credentials: 'omit' });
    if (!res.ok) {
      return null;
    }
    return new Uint8Array(await res.arrayBuffer());
  } catch {
    return null;
  }
}

function keep(title: string, filled: Uint8Array): PdfFillOutcome {
  let url: string;
  let byteLength: number;
  try {
    const blob = new Blob([filled.slice()], { type: 'application/pdf' });
    byteLength = blob.size;
    url = URL.createObjectURL(blob);
  } catch {
    return WRITE_FAILED;
  }
  const id = newId();
  const fileName = pdfFileName(title);
  documents.set(id, { url, fileName });
  return { kind: 'filled', document: { id, fileName, byteLength } };
}

async function fill(
  form: FillableForm,
  values: FormFillValues,
  opts: { copies: number; packetNotice: string },
): Promise<PdfFillOutcome> {
  try {
    const bytes = await download(form.file.url);
    if (bytes === null) {
      return { kind: 'download_failed' };
    }
    const hash = toHex(await crypto.subtle.digest('SHA-256', bytes));
    if (hash !== form.sha256.toLowerCase()) {
      return { kind: 'changed' };
    }
    // D-164: the filler and its PDF library stay out of every route's chunks
    const { fillForm } = await import('@citizenrun/shared/forms');
    const result = await fillForm(bytes, form.fieldMap, values, {
      copies: opts.copies,
      packetNotice: opts.packetNotice,
    });
    switch (result.kind) {
      case 'value_too_long':
        return { kind: 'value_too_long', source: result.source, maxLength: result.maxLength };
      case 'failed':
        return FILL_FAILED;
      case 'filled':
        return keep(form.title, result.bytes);
    }
  } catch {
    return FILL_FAILED;
  }
}

function saveAs(url: string, fileName: string): void {
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

/**
 * Not async: the browser allows a new tab only during the press, so the work is done before this
 * returns. With `noopener` window.open answers null by design, so a blocked tab cannot be told apart.
 */
function output(handle: PdfDocumentHandle, action: PdfOutputAction): Promise<PdfOutputOutcome> {
  const entry = documents.get(handle.id);
  if (entry === undefined) {
    return Promise.resolve('failed');
  }
  try {
    switch (action) {
      case 'preview':
      case 'print':
        window.open(entry.url, '_blank', 'noopener');
        return Promise.resolve('done');
      case 'download':
        saveAs(entry.url, entry.fileName);
        return Promise.resolve('done');
      case 'share':
        return Promise.resolve('unsupported');
    }
  } catch {
    return Promise.resolve('failed');
  }
}

function discard(handle: PdfDocumentHandle): void {
  const entry = documents.get(handle.id);
  if (entry === undefined) {
    return;
  }
  documents.delete(handle.id);
  try {
    URL.revokeObjectURL(entry.url);
  } catch {
    // dropped: the page's end frees the blob
  }
}

export const pdf: PdfModule = {
  rememberSupported: false,
  outputs: { preview: true, share: false, print: true, download: true },
  fill,
  output,
  discard,
  discardAll: () => {
    for (const [id, { fileName }] of [...documents]) discard({ id, fileName, byteLength: 0 });
  },
  // D-174: the web never stores form details
  remember: () => Promise.resolve(),
  loadRemembered: () => Promise.resolve(null),
  forgetRemembered: () => Promise.resolve(),
  isForgetPending: () => false,
  tidy: () => Promise.resolve(),
};

export type * from './types';
