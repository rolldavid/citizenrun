// Inspection of a stored form (PIPE-forms "Inspection"): what D-334's fillable test needs to know.
import {
  EncryptedPDFError,
  PDFButton,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFSignature,
  PDFTextField,
} from '@cantoo/pdf-lib';

export type PdfInspection =
  | { readonly readable: false; readonly reason: 'not_pdf' | 'unreadable' }
  | {
      readonly readable: true;
      readonly encrypted: boolean;
      readonly needsUserPassword: boolean;
      readonly hasXfa: boolean;
      readonly xfaOnly: boolean;
      readonly hasAcroFormFields: boolean;
      readonly fieldCount: number;
      readonly richTextFields: number;
      readonly buttonFields: number;
      readonly signatureFields: number;
      readonly pageCount: number;
    };

const PDF_HEADER = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-

/** True when the bytes start with `%PDF-`. */
export function startsWithPdfHeader(bytes: Uint8Array): boolean {
  return PDF_HEADER.every((byte, index) => bytes[index] === byte);
}

const EOF_MARKER = '%%EOF';
/** Readers look for the end-of-file marker within the last 1,024 bytes. */
const EOF_WINDOW = 1024;

/** True when `%%EOF` is in the last 1,024 bytes: a file cut short has lost it. */
export function hasEndMarker(bytes: Uint8Array): boolean {
  const tail = bytes.subarray(Math.max(0, bytes.byteLength - EOF_WINDOW));
  return new TextDecoder('latin1').decode(tail).includes(EOF_MARKER);
}

/** A file whose user password is not empty: it cannot be opened, so it cannot be filled. */
export class UserPasswordError extends Error {
  override readonly name = 'UserPasswordError';
}

const LOAD_OPTIONS = { updateMetadata: false, preserveXFA: true } as const;

/**
 * Opens a PDF as the filler does: an owner-password-only file with the empty user password
 * (D-040). XFA is kept, so reading the form never strips it. Throws UserPasswordError when the
 * empty password does not open an encrypted file, and the library's error for anything else.
 */
export async function openPdf(
  bytes: Uint8Array,
): Promise<{ doc: PDFDocument; encrypted: boolean }> {
  try {
    return { doc: await PDFDocument.load(bytes, LOAD_OPTIONS), encrypted: false };
  } catch (error) {
    if (!(error instanceof EncryptedPDFError)) {
      throw error;
    }
  }
  try {
    return {
      doc: await PDFDocument.load(bytes, { ...LOAD_OPTIONS, password: '' }),
      encrypted: true,
    };
  } catch {
    throw new UserPasswordError('the file needs a user password');
  }
}

const NO_FIELDS = {
  hasXfa: false,
  xfaOnly: false,
  hasAcroFormFields: false,
  fieldCount: 0,
  richTextFields: 0,
  buttonFields: 0,
  signatureFields: 0,
  pageCount: 0,
} as const;

/** What the file is: a PDF at all, encrypted, behind a user password, XFA, and its fields. */
export async function inspectPdf(bytes: Uint8Array): Promise<PdfInspection> {
  if (!startsWithPdfHeader(bytes)) {
    return { readable: false, reason: 'not_pdf' };
  }
  // The library opens a cut file leniently and finds part of it; the stage never ships such a file.
  if (!hasEndMarker(bytes)) {
    return { readable: false, reason: 'unreadable' };
  }
  let opened: { doc: PDFDocument; encrypted: boolean };
  try {
    opened = await openPdf(bytes);
  } catch (error) {
    if (error instanceof UserPasswordError) {
      return { readable: true, encrypted: true, needsUserPassword: true, ...NO_FIELDS };
    }
    return { readable: false, reason: 'unreadable' };
  }
  try {
    const { doc, encrypted } = opened;
    // Read before getForm(), which would drop the XFA entry of a document loaded without it.
    const acroForm = doc.catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict);
    const hasXfa = acroForm?.has(PDFName.of('XFA')) ?? false;
    const fields = doc.getForm().getFields();
    const fieldCount = fields.length;
    return {
      readable: true,
      encrypted,
      needsUserPassword: false,
      hasXfa,
      xfaOnly: hasXfa && fieldCount === 0,
      hasAcroFormFields: fieldCount > 0,
      fieldCount,
      richTextFields: fields.filter((f) => f instanceof PDFTextField && f.isRichFormatted()).length,
      buttonFields: fields.filter((f) => f instanceof PDFButton).length,
      signatureFields: fields.filter((f) => f instanceof PDFSignature).length,
      pageCount: doc.getPageCount(),
    };
  } catch {
    return { readable: false, reason: 'unreadable' };
  }
}

/** D-334: AcroForm fields present, no user password, not XFA-only. */
export function fillableEligible(i: PdfInspection): boolean {
  return i.readable && i.hasAcroFormFields && !i.needsUserPassword && !i.xfaOnly;
}
