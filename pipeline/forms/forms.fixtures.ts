// Fixture forms the stage 12 tests build with the PDF library: made-up fields, never an official
// form (those are the committed blanks under __fixtures__/).
import { PDFDocument, PDFName, PDFString } from '@cantoo/pdf-lib';
import type { PDFPage } from '@cantoo/pdf-lib';

const LETTER: [number, number] = [612, 792];

/** A signature field, which the library cannot create: a /Sig widget added to the AcroForm. */
export function addSignature(doc: PDFDocument, page: PDFPage, name: string): void {
  const dict = doc.context.obj({
    FT: 'Sig',
    T: PDFString.of(name),
    Type: 'Annot',
    Subtype: 'Widget',
    Rect: [300, 60, 520, 100],
    F: 4,
    P: page.ref,
  });
  const ref = doc.context.register(dict);
  page.node.addAnnot(ref);
  doc.getForm().acroForm.addField(ref);
}

/** One page with `count` text fields `fixture_1` to `fixture_<count>`. */
export async function fixtureAcroForm(count: number): Promise<PDFDocument> {
  const doc = await PDFDocument.create();
  const page = doc.addPage(LETTER);
  const form = doc.getForm();
  for (let i = 1; i <= count; i += 1) {
    form
      .createTextField(`fixture_${String(i)}`)
      .addToPage(page, { x: 50, y: 760 - i * 30, width: 200, height: 20 });
  }
  return doc;
}

/** A page of text and no form at all. */
export async function fixtureFlatPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.addPage(LETTER).drawText('Fixture flat form', { x: 50, y: 700, size: 12 });
  return doc.save();
}

/** An AcroForm whose dictionary also has an XFA entry, with `count` fields (0: XFA only). */
export async function fixtureXfaForm(count: number): Promise<Uint8Array> {
  const doc = await fixtureAcroForm(count);
  doc.getForm().acroForm.dict.set(PDFName.of('XFA'), PDFString.of('<xdp:xdp/>'));
  // Saving with appearance updates would read the form again and strip the XFA entry.
  return doc.save({ updateFieldAppearances: false });
}

/** `doc` saved encrypted: an empty user password opens it unless `userPassword` is given. */
export async function fixtureEncrypted(doc: PDFDocument, userPassword = ''): Promise<Uint8Array> {
  doc.encrypt({ userPassword, ownerPassword: 'owner-pw' });
  return doc.save();
}

/**
 * Every kind of field the map check meets: text `name` (MaxLen 20) and `address`, checkbox
 * `party_dem`, radio `line` (dem, ind), dropdown `district` (1, 2), signature `sig`, text
 * `oath_initials` and push button `print`.
 */
export async function fixtureEveryField(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage(LETTER);
  const form = doc.getForm();
  const name = form.createTextField('name');
  name.setMaxLength(20);
  name.addToPage(page, { x: 50, y: 700, width: 300, height: 20 });
  form.createTextField('address').addToPage(page, { x: 50, y: 660, width: 400, height: 20 });
  form.createCheckBox('party_dem').addToPage(page, { x: 50, y: 580, width: 15, height: 15 });
  const line = form.createRadioGroup('line');
  line.addOptionToPage('dem', page, { x: 50, y: 540, width: 15, height: 15 });
  line.addOptionToPage('ind', page, { x: 100, y: 540, width: 15, height: 15 });
  const district = form.createDropdown('district');
  district.addOptions(['1', '2']);
  district.addToPage(page, { x: 50, y: 500, width: 100, height: 20 });
  form.createTextField('oath_initials').addToPage(page, { x: 50, y: 460, width: 60, height: 20 });
  form.createButton('print').addToPage('Print', page, { x: 400, y: 740, width: 80, height: 20 });
  addSignature(doc, page, 'sig');
  return doc.save();
}

/** A petition sheet: header fields `candidate` and `office`, then `rows` empty signer rows. */
export async function fixturePetitionSheet(rows: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage(LETTER);
  const form = doc.getForm();
  form.createTextField('candidate').addToPage(page, { x: 50, y: 740, width: 300, height: 20 });
  form.createTextField('office').addToPage(page, { x: 50, y: 710, width: 300, height: 20 });
  for (let row = 1; row <= rows; row += 1) {
    const y = 680 - row * 30;
    page.drawText(String(row), { x: 30, y: y + 5, size: 8 });
    form
      .createTextField(`signer_${String(row)}`)
      .addToPage(page, { x: 50, y, width: 500, height: 20 });
  }
  return doc.save();
}

/** Three pages; a text field `candidate` on the first. */
export async function fixtureThreePageForm(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const first = doc.addPage(LETTER);
  doc.addPage(LETTER).drawText('Fixture page two', { x: 50, y: 700, size: 12 });
  doc.addPage(LETTER).drawText('Fixture page three', { x: 50, y: 700, size: 12 });
  doc
    .getForm()
    .createTextField('candidate')
    .addToPage(first, { x: 50, y: 700, width: 300, height: 20 });
  return doc.save();
}
