import { EncryptedPDFError, PDFDocument, PDFName, PDFString, PDFTextField } from '@cantoo/pdf-lib';
import type { PDFPage } from '@cantoo/pdf-lib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fillForm } from './fill.ts';
import type { FormFieldMap, FormValues } from './values.ts';

type Map = NonNullable<FormFieldMap>;
type Field = Map['fields'][number];

const NOTICE =
  'Prepared from official forms on November 2, 2026. Confirm with your election office.';

/** A signature field, which the library cannot create: a /Sig widget added to the AcroForm. */
function addSignature(doc: PDFDocument, page: PDFPage, name: string): void {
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

/** The fixture form: one US Letter page with every kind of field the filler meets. */
async function fixtureForm(opts: { richAddress?: boolean; ownerPassword?: boolean } = {}) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  const form = doc.getForm();
  const name = form.createTextField('name');
  name.setMaxLength(20);
  name.addToPage(page, { x: 50, y: 700, width: 300, height: 20 });
  const address = form.createTextField('address');
  address.addToPage(page, { x: 50, y: 660, width: 400, height: 20 });
  if (opts.richAddress === true) {
    address.enableRichFormatting();
  }
  form.createTextField('office').addToPage(page, { x: 50, y: 620, width: 300, height: 20 });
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
  if (opts.ownerPassword === true) {
    doc.encrypt({ userPassword: '', ownerPassword: 'owner-pw' });
  }
  return doc.save();
}

function field(
  pdfName: string,
  type: Field['type'],
  source: Field['source'],
  extra: Partial<Field> = {},
): Field {
  return { pdfName, type, source, optionValue: null, maxLength: null, note: null, ...extra };
}

function fixtureMap(overrides: Partial<Map> = {}): Map {
  return {
    fields: [
      field('name', 'text', 'name'),
      field('address', 'text', 'address'),
      field('office', 'text', 'office'),
      field('party_dem', 'checkbox', 'party', { optionValue: 'dem' }),
      field('line', 'radio', 'party', { optionValue: 'dem' }),
      field('district', 'choice', 'district'),
    ],
    neverFill: ['oath_initials', 'sig'],
    flatten: false,
    rowsPerSheet: null,
    ...overrides,
  };
}

const VALUES: FormValues = {
  name: 'Fixture Candidate',
  address: '1 Fixture Way, Fixture City',
  office: 'Fixture Office',
  district: '2',
  election_date: null,
  party: 'dem',
};

async function readBack(bytes: Uint8Array): Promise<PDFDocument> {
  try {
    return await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (error) {
    if (!(error instanceof EncryptedPDFError)) {
      throw error;
    }
    return PDFDocument.load(bytes, { updateMetadata: false, password: '' });
  }
}

function latin1(bytes: Uint8Array): string {
  return new TextDecoder('latin1').decode(bytes);
}

async function filled(...args: Parameters<typeof fillForm>): Promise<Uint8Array> {
  const result = await fillForm(...args);
  if (result.kind !== 'filled') {
    throw new Error(`expected a filled form, got ${result.kind}`);
  }
  return result.bytes;
}

const ONE = { copies: 1, packetNotice: NOTICE };

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('fillForm', () => {
  it('fills text, checkbox, radio and choice and reads them back', async () => {
    const out = await readBack(await filled(await fixtureForm(), fixtureMap(), VALUES, ONE));
    const form = out.getForm();
    expect(form.getTextField('name').getText()).toBe('Fixture Candidate');
    expect(form.getTextField('address').getText()).toBe('1 Fixture Way, Fixture City');
    expect(form.getTextField('office').getText()).toBe('Fixture Office');
    expect(form.getCheckBox('party_dem').isChecked()).toBe(true);
    expect(form.getRadioGroup('line').getSelected()).toBe('dem');
    expect(form.getDropdown('district').getSelected()).toEqual(['2']);
  });

  it('ticks an option only when the value equals it, folded', async () => {
    const values = { ...VALUES, party: '  ＤＥＭ ' };
    const out = await readBack(await filled(await fixtureForm(), fixtureMap(), values, ONE));
    expect(out.getForm().getCheckBox('party_dem').isChecked()).toBe(true);
    const other = await readBack(
      await filled(await fixtureForm(), fixtureMap(), { ...VALUES, party: 'ind' }, ONE),
    );
    expect(other.getForm().getCheckBox('party_dem').isChecked()).toBe(false);
    expect(other.getForm().getRadioGroup('line').getSelected()).toBeUndefined();
  });

  it('blocks an overlong value and writes nothing', async () => {
    const result = await fillForm(
      await fixtureForm(),
      fixtureMap(),
      { ...VALUES, name: 'x'.repeat(21) },
      ONE,
    );
    expect(result).toEqual({ kind: 'value_too_long', source: 'name', maxLength: 20 });
  });

  it("the map's limit applies where the PDF has none", async () => {
    const map = fixtureMap();
    map.fields[1] = field('address', 'text', 'address', { maxLength: 10 });
    const result = await fillForm(
      await fixtureForm(),
      map,
      { ...VALUES, address: 'x'.repeat(11) },
      ONE,
    );
    expect(result).toEqual({ kind: 'value_too_long', source: 'address', maxLength: 10 });
  });

  it('WinAnsi values use Helvetica', async () => {
    const bytes = await filled(await fixtureForm(), fixtureMap(), VALUES, ONE);
    const text = latin1(bytes);
    expect(text).toMatch(/\/BaseFont\s*\/Helvetica/);
    expect(text).not.toMatch(/\/BaseFont\s*\/[A-Za-z0-9+-]*NotoSans/);
  });

  it('a name outside WinAnsi embeds Noto Sans', async () => {
    const bytes = await filled(
      await fixtureForm(),
      fixtureMap(),
      { ...VALUES, name: 'Łukasz Nguyễn' },
      ONE,
    );
    expect(latin1(bytes)).toMatch(/\/BaseFont\s*\/[A-Za-z0-9+-]*NotoSans/);
    const name = (await readBack(bytes)).getForm().getTextField('name');
    expect(name.getText()).toBe('Łukasz Nguyễn');
    const widget = name.acroField.getWidgets()[0];
    expect(widget?.getNormalAppearance()).toBeDefined();
  });

  it('rich text is turned off', async () => {
    const blank = await fixtureForm({ richAddress: true });
    const before = (await readBack(blank)).getForm().getTextField('address');
    expect(before.isRichFormatted()).toBe(true);
    const out = await readBack(await filled(blank, fixtureMap(), VALUES, ONE));
    expect(out.getForm().getTextField('address').isRichFormatted()).toBe(false);
  });

  it('never touches signature or never-fill fields', async () => {
    const out = (
      await readBack(await filled(await fixtureForm(), fixtureMap(), VALUES, ONE))
    ).getForm();
    expect(out.getTextField('oath_initials').getText()).toBeUndefined();
    const sig = out.getSignature('sig');
    expect(sig.acroField.dict.get(PDFName.of('V'))).toBeUndefined();
  });

  it('buttons are removed', async () => {
    const out = await readBack(await filled(await fixtureForm(), fixtureMap(), VALUES, ONE));
    expect(out.getForm().getFieldMaybe('print')).toBeUndefined();
    expect(out.getForm().getFieldMaybe('name')).toBeInstanceOf(PDFTextField);
  });

  it('flattens when told', async () => {
    const out = await readBack(
      await filled(await fixtureForm(), fixtureMap({ flatten: true }), VALUES, ONE),
    );
    expect(out.getForm().getFields()).toHaveLength(0);
  });

  it('copies repeat the pages and flatten', async () => {
    const out = await readBack(
      await filled(await fixtureForm(), fixtureMap(), VALUES, { copies: 7, packetNotice: NOTICE }),
    );
    expect(out.getPageCount()).toBe(7);
    expect(out.getForm().getFields()).toHaveLength(0);
  });

  it('copies must be a positive integer', async () => {
    const blank = await fixtureForm();
    for (const copies of [0, 1.5]) {
      expect(await fillForm(blank, fixtureMap(), VALUES, { copies, packetNotice: NOTICE })).toEqual(
        {
          kind: 'failed',
        },
      );
    }
    expect(await fillForm(blank, fixtureMap(), VALUES, { copies: 1, packetNotice: '' })).toEqual({
      kind: 'failed',
    });
  });

  it('a map that does not match its file fails', async () => {
    const blank = await fixtureForm();
    const maps: FormFieldMap[] = [
      fixtureMap({ fields: [field('no_such_field', 'text', 'name')] }),
      fixtureMap({ fields: [field('sig', 'text', 'name')], neverFill: [] }),
      fixtureMap({ fields: [field('party_dem', 'text', 'name')] }),
      fixtureMap({ fields: [field('oath_initials', 'text', 'name')] }),
      null,
    ];
    for (const map of maps) {
      expect(await fillForm(blank, map, VALUES, ONE)).toEqual({ kind: 'failed' });
    }
  });

  it('a damaged file fails', async () => {
    const bytes = await filled(await fixtureForm(), fixtureMap(), VALUES, ONE);
    expect(await fillForm(bytes.slice(0, 300), fixtureMap(), VALUES, ONE)).toEqual({
      kind: 'failed',
    });
  });

  it('an owner-password-protected form is filled', async () => {
    const blank = await fixtureForm({ ownerPassword: true });
    await expect(PDFDocument.load(blank)).rejects.toBeInstanceOf(EncryptedPDFError);
    const bytes = await filled(blank, fixtureMap(), VALUES, ONE);
    // The filled copy opens without any password.
    const out = await PDFDocument.load(bytes, { updateMetadata: false });
    expect(out.isEncrypted).toBe(false);
    expect(out.getForm().getTextField('name').getText()).toBe('Fixture Candidate');
  });

  it('makes no network call', async () => {
    const fetchStub = vi.fn(() => {
      throw new Error('no fetch');
    });
    const xhrStub = vi.fn(() => {
      throw new Error('no XMLHttpRequest');
    });
    vi.stubGlobal('fetch', fetchStub);
    vi.stubGlobal('XMLHttpRequest', xhrStub);
    const result = await fillForm(
      await fixtureForm(),
      fixtureMap({ flatten: true }),
      { ...VALUES, name: 'Łukasz Nguyễn' },
      { copies: 2, packetNotice: NOTICE },
    );
    expect(result.kind).toBe('filled');
    expect(fetchStub).not.toHaveBeenCalled();
    expect(xhrStub).not.toHaveBeenCalled();
  });
});
