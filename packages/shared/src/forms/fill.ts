// The one form filler of the app and the pipeline's fill test (D-334 as D-545 changes it; PIPE-forms).
// It imports no logger, calls no fetch, opens no socket and reads no clock (INV-11).
import {
  EncryptedPDFError,
  PDFButton,
  PDFCheckBox,
  PDFDocument,
  PDFDropdown,
  PDFInvalidObject,
  PDFName,
  PDFOptionList,
  PDFPage,
  PDFRadioGroup,
  PDFRawStream,
  PDFSignature,
  PDFTextField,
  StandardFonts,
  rgb,
} from '@cantoo/pdf-lib';
import type { PDFField, PDFForm, PDFRef } from '@cantoo/pdf-lib';
import { Encodings } from '@cantoo/pdf-lib/standard-fonts';
import fontkit from '@pdf-lib/fontkit';
import { decodeBase64 } from './base64.ts';
import { NOTO_SANS_REGULAR_BASE64 } from './noto-sans.ts';
import { codePointLength, normaliseOption } from './values.ts';
import type { FormFieldMap, FormSource, FormValues } from './values.ts';

export type FillFormResult =
  | { kind: 'filled'; bytes: Uint8Array }
  | { kind: 'value_too_long'; source: FormSource; maxLength: number }
  | { kind: 'failed' };

type MappedField = NonNullable<FormFieldMap>['fields'][number];
type Resolved = { readonly entry: MappedField; readonly field: PDFField };

const FAILED: FillFormResult = { kind: 'failed' };
const NOTICE_SIZE = 7;
const NOTICE_X = 36;
const NOTICE_Y = 14;

class MapMismatch extends Error {
  override readonly name = 'MapMismatch';
}

const LATIN1 = new TextDecoder('latin1');

/**
 * A decrypted file keeps its old cross-reference stream as an unreadable object that still names
 * the encryption dictionary, and its expanded object streams; saved as they are, the output would
 * read as encrypted again. Both are dropped: nothing refers to them.
 */
function dropEncryptionLeftovers(doc: PDFDocument): void {
  const stale: PDFRef[] = [];
  for (const [ref, object] of doc.context.enumerateIndirectObjects()) {
    if (object instanceof PDFInvalidObject) {
      const raw = new Uint8Array(object.sizeInBytes());
      object.copyBytesInto(raw, 0);
      if (LATIN1.decode(raw).includes('/XRef')) {
        stale.push(ref);
      }
    } else if (object instanceof PDFRawStream) {
      const type = object.dict.get(PDFName.of('Type'));
      if (type === PDFName.of('XRef') || type === PDFName.of('ObjStm')) {
        stale.push(ref);
      }
    }
  }
  for (const ref of stale) {
    doc.context.delete(ref);
  }
}

/**
 * Opens the file; an owner-password-only file is opened with the empty user password (D-040).
 * XFA is kept on load and removed by the caller, so the library writes no warning to the console.
 */
async function load(bytes: Uint8Array): Promise<PDFDocument> {
  const options = { updateMetadata: false, preserveXFA: true } as const;
  try {
    return await PDFDocument.load(bytes, options);
  } catch (error) {
    if (!(error instanceof EncryptedPDFError)) {
      throw error;
    }
    const doc = await PDFDocument.load(bytes, { ...options, password: '' });
    dropEncryptionLeftovers(doc);
    return doc;
  }
}

function typeMatches(entry: MappedField, field: PDFField): boolean {
  switch (entry.type) {
    case 'text':
      return field instanceof PDFTextField;
    case 'checkbox':
      return field instanceof PDFCheckBox;
    case 'radio':
      return field instanceof PDFRadioGroup;
    case 'choice':
      return field instanceof PDFDropdown || field instanceof PDFOptionList;
  }
}

/** Every mapped field by name, or MapMismatch: a map that does not match its file fills nothing. */
function resolveFields(form: PDFForm, map: NonNullable<FormFieldMap>): readonly Resolved[] {
  const neverFill = new Set(map.neverFill);
  return map.fields.map((entry) => {
    const field = form.getFieldMaybe(entry.pdfName);
    if (
      field === undefined ||
      neverFill.has(entry.pdfName) ||
      field instanceof PDFSignature ||
      field instanceof PDFButton ||
      !typeMatches(entry, field)
    ) {
      throw new MapMismatch();
    }
    return { entry, field };
  });
}

/** The value a mapped field writes: null when the source has none or only white space. */
function valueOf(values: FormValues, entry: MappedField): string | null {
  const value = values[entry.source];
  return value === null || value.trim() === '' ? null : value;
}

/** The first mapped text value longer than its limit (the map's or the PDF's, the smaller). */
function firstTooLong(
  resolved: readonly Resolved[],
  values: FormValues,
): { source: FormSource; maxLength: number } | null {
  for (const { entry, field } of resolved) {
    const value = valueOf(values, entry);
    if (value === null || !(field instanceof PDFTextField)) {
      continue;
    }
    const limits = [entry.maxLength, field.getMaxLength()].filter(
      (limit): limit is number => typeof limit === 'number',
    );
    if (limits.length === 0) {
      continue;
    }
    const max = Math.min(...limits);
    if (codePointLength(value) > max) {
      return { source: entry.source, maxLength: max };
    }
  }
  return null;
}

/** The choice option a value selects when the map names none: the option equal to it, folded. */
function matchingOption(field: PDFDropdown | PDFOptionList, value: string): string | null {
  const wanted = normaliseOption(value);
  return field.getOptions().find((option) => normaliseOption(option) === wanted) ?? null;
}

/** The text each write draws, so the font can be chosen before anything is written. */
function drawnText(resolved: readonly Resolved[], values: FormValues): readonly string[] {
  const out: string[] = [];
  for (const { entry, field } of resolved) {
    const value = valueOf(values, entry);
    if (value === null) {
      continue;
    }
    if (field instanceof PDFTextField) {
      out.push(value);
    } else if (
      (field instanceof PDFDropdown || field instanceof PDFOptionList) &&
      entry.optionValue === null
    ) {
      const option = matchingOption(field, value);
      if (option !== null) {
        out.push(option);
      }
    }
  }
  return out;
}

/**
 * True when Helvetica can draw every character. The library's encodeText draws '?' for a
 * character outside WinAnsi instead of throwing, so the encoding table is asked directly.
 */
function isWinAnsi(s: string): boolean {
  return Array.from(s).every((char) =>
    Encodings.WinAnsi.canEncodeUnicodeCodePoint(char.codePointAt(0) ?? -1),
  );
}

function write({ entry, field }: Resolved, value: string): void {
  const option = entry.optionValue;
  const equalsOption = option !== null && normaliseOption(value) === normaliseOption(option);
  if (field instanceof PDFTextField) {
    field.setText(value);
  } else if (field instanceof PDFCheckBox) {
    if (option === null || equalsOption) {
      field.check();
    }
  } else if (field instanceof PDFRadioGroup) {
    if (option !== null && equalsOption) {
      field.select(option);
    }
  } else if (field instanceof PDFDropdown || field instanceof PDFOptionList) {
    if (option === null) {
      const found = matchingOption(field, value);
      if (found !== null) {
        field.select(found);
      }
    } else if (equalsOption) {
      field.select(option);
    }
  }
}

/**
 * The output document: `doc` itself for one copy; otherwise a new document holding its pages
 * `copies` times in order. The pages are copied once; each further copy is a new page object that
 * shares the copied content, so a packet of thousands of sheets carries each font once.
 */
async function withCopies(doc: PDFDocument, copies: number): Promise<PDFDocument> {
  if (copies === 1) {
    return doc;
  }
  const output = await PDFDocument.create({ updateMetadata: false });
  const pages = await output.copyPages(doc, doc.getPageIndices());
  for (let copy = 0; copy < copies; copy += 1) {
    for (const page of pages) {
      if (copy === 0) {
        output.addPage(page);
      } else {
        const node = page.node.clone();
        // A copy carries no annotation of its own: links stay on the first sheet only.
        node.delete(PDFName.of('Annots'));
        output.addPage(PDFPage.of(node, output.context.register(node), output));
      }
    }
  }
  return output;
}

/**
 * Fills an official form (D-334, D-545): the mapped fields only, Helvetica for WinAnsi text and
 * the bundled Noto Sans otherwise, buttons removed, flattened when the map says so or when several
 * copies are asked for, and the packet notice drawn on every page. Never throws.
 */
export async function fillForm(
  bytes: Uint8Array,
  fieldMap: FormFieldMap,
  values: FormValues,
  opts: { copies: number; packetNotice: string },
): Promise<FillFormResult> {
  try {
    if (
      fieldMap === null ||
      !Number.isInteger(opts.copies) ||
      opts.copies < 1 ||
      opts.packetNotice === ''
    ) {
      return FAILED;
    }
    const doc = await load(bytes);
    doc.registerFontkit(fontkit);
    const form = doc.getForm();
    if (form.hasXFA()) {
      form.deleteXFA();
    }
    const resolved = resolveFields(form, fieldMap);

    const tooLong = firstTooLong(resolved, values);
    if (tooLong !== null) {
      return { kind: 'value_too_long', ...tooLong };
    }

    for (const field of form.getFields()) {
      if (field instanceof PDFTextField && field.isRichFormatted()) {
        field.disableRichFormatting();
      }
    }

    // The packet's pages carry the notice; with several copies they are a new document.
    const flatten = fieldMap.flatten || opts.copies > 1;
    const helvetica = await doc.embedFont(StandardFonts.Helvetica);
    const needsNoto = [...drawnText(resolved, values), opts.packetNotice].some(
      (s) => !isWinAnsi(s),
    );
    const noto = needsNoto
      ? await doc.embedFont(decodeBase64(NOTO_SANS_REGULAR_BASE64), { subset: false })
      : null;

    for (const item of resolved) {
      const value = valueOf(values, item.entry);
      if (value !== null) {
        write(item, value);
      }
    }
    if (noto !== null) {
      form.updateFieldAppearances(noto);
    }
    for (const field of form.getFields()) {
      if (field instanceof PDFButton) {
        form.removeField(field);
      }
    }
    if (flatten) {
      form.flatten();
    }

    // The notice is drawn before the copies are made, so every copy carries it.
    const noticeFont = isWinAnsi(opts.packetNotice) ? helvetica : noto;
    if (noticeFont === null) {
      return FAILED;
    }
    for (const page of doc.getPages()) {
      const crop = page.getCropBox();
      page.drawText(opts.packetNotice, {
        x: crop.x + NOTICE_X,
        y: crop.y + NOTICE_Y,
        size: NOTICE_SIZE,
        font: noticeFont,
        color: rgb(0, 0, 0),
      });
    }

    const output = await withCopies(doc, opts.copies);
    const out = await output.save({ useObjectStreams: false });
    return { kind: 'filled', bytes: out };
  } catch {
    return FAILED;
  }
}
