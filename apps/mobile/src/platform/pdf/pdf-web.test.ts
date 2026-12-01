import { PDFDocument } from '@cantoo/pdf-lib';
import { marker } from '@citizenrun/shared/testing';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import type * as WebIndex from './index.web';
import type { FillableForm, FormFillValues, PdfModule } from './types';

// The web file in unit:mobile with the browser globals it reads stubbed (the test seam's rule for
// web files); the filler and its PDF library real.

// The filler stays the real module. It is loaded once, while the file is collected, and kept across
// vi.resetModules(): loading it inside a case would put its start-up time under the case's timeout.
const filler = vi.hoisted(() => {
  const holder: { module: unknown } = { module: null };
  return holder;
});
vi.mock('@citizenrun/shared/forms', async (importOriginal) => {
  filler.module ??= await importOriginal();
  return filler.module;
});
const { fillForm } = await import('@citizenrun/shared/forms');
// the module graph is transformed once here; each case then loads it afresh
await vi.importActual('./index.web');

type FakeAnchor = {
  href: string;
  download: string;
  click: ReturnType<typeof vi.fn>;
  remove: ReturnType<typeof vi.fn>;
};

const FORM_ID = '0195d2c4-0000-7000-8000-0000000000f2';
const PACKET_NOTICE = 'Fixture packet line.';
const BLOB_URL = 'blob:https://example.test/0195d2c4-0000-7000-8000-0000000000b1';
const CONSOLE_METHODS = ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const;
const EMPTY: FormFillValues = {
  name: null,
  address: null,
  office: null,
  district: null,
  election_date: null,
  party: null,
};

const anchors: FakeAnchor[] = [];
const body = { appendChild: vi.fn((node: FakeAnchor) => node) };
const doc = {
  createElement: vi.fn((tag: string): FakeAnchor => {
    if (tag !== 'a') throw new Error('fixture: only anchors');
    const anchor: FakeAnchor = { href: '', download: '', click: vi.fn(), remove: vi.fn() };
    anchors.push(anchor);
    return anchor;
  }),
  body,
};
const win = { open: vi.fn<(url: string, target: string, features: string) => null>(() => null) };

function storageStub() {
  return { getItem: vi.fn(() => null), setItem: vi.fn(), removeItem: vi.fn(), clear: vi.fn() };
}
const local = storageStub();
const session = storageStub();
const idb = { open: vi.fn(), deleteDatabase: vi.fn() };
const realCrypto = globalThis.crypto;
const realSubtle = realCrypto.subtle;
const subtle = {
  digest: vi.fn((algorithm: string, data: BufferSource) => realSubtle.digest(algorithm, data)),
};

let blank: Uint8Array;
let form: FillableForm;
let pdf: PdfModule;
let createObjectURL: MockInstance<(blob: Blob) => string>;
let revokeObjectURL: MockInstance<(url: string) => void>;
let consoleSpies: MockInstance[] = [];

beforeAll(async () => {
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([612, 792]);
  const pdfForm = pdfDoc.getForm();
  pdfForm
    .createTextField('fixture_name')
    .addToPage(page, { x: 72, y: 700, width: 300, height: 20 });
  pdfForm
    .createTextField('fixture_address')
    .addToPage(page, { x: 72, y: 660, width: 300, height: 20 });
  blank = await pdfDoc.save();
  const digest = await realSubtle.digest('SHA-256', blank.slice());
  const sha256 = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
  form = {
    id: FORM_ID,
    title: 'Fixture Declaration of Candidacy',
    sha256,
    file: {
      key: `civic/forms/${sha256}.pdf`,
      url: `https://media.example.test/civic/forms/${sha256}.pdf?X-Amz-Signature=fixture`,
    },
    sheetsToPrint: null,
    fieldMap: {
      fields: [
        {
          pdfName: 'fixture_name',
          type: 'text',
          source: 'name',
          optionValue: null,
          maxLength: 40,
          note: null,
        },
        {
          pdfName: 'fixture_address',
          type: 'text',
          source: 'address',
          optionValue: null,
          maxLength: null,
          note: null,
        },
      ],
      neverFill: [],
      flatten: false,
      rowsPerSheet: null,
    },
  };
  // the library's first fill builds its font tables; done here, outside every case's timeout
  await fillForm(
    blank,
    form.fieldMap,
    { ...EMPTY, name: 'Fixture Runner' },
    {
      copies: 1,
      packetNotice: PACKET_NOTICE,
    },
  );
});

function spyNetwork() {
  const spy = vi.fn((_input: unknown, _init?: RequestInit): Promise<Response> =>
    Promise.resolve(new Response(blank.slice(), { status: 200 })),
  );
  vi.stubGlobal('fetch', spy);
  return spy;
}

async function filledDocument() {
  spyNetwork();
  const outcome = await pdf.fill(
    form,
    { ...EMPTY, name: 'Fixture Runner' },
    { copies: 1, packetNotice: PACKET_NOTICE },
  );
  if (outcome.kind !== 'filled') throw new Error(`fixture: fill answered ${outcome.kind}`);
  return outcome.document;
}

beforeEach(async () => {
  anchors.length = 0;
  body.appendChild.mockClear();
  doc.createElement.mockClear();
  win.open.mockClear();
  subtle.digest.mockClear();
  for (const stub of [local, session]) {
    for (const fn of Object.values(stub)) fn.mockClear();
  }
  idb.open.mockClear();
  idb.deleteDatabase.mockClear();
  vi.stubGlobal('document', doc);
  vi.stubGlobal('window', win);
  vi.stubGlobal('localStorage', local);
  vi.stubGlobal('sessionStorage', session);
  vi.stubGlobal('indexedDB', idb);
  vi.stubGlobal('crypto', {
    subtle,
    getRandomValues: (array: Uint8Array<ArrayBuffer>) => realCrypto.getRandomValues(array),
  });
  createObjectURL = vi.spyOn(URL, 'createObjectURL').mockImplementation(() => BLOB_URL);
  revokeObjectURL = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  consoleSpies = CONSOLE_METHODS.map((method) => vi.spyOn(console, method));
  vi.resetModules();
  pdf = (await vi.importActual<typeof WebIndex>('./index.web')).pdf;
});

afterEach(() => {
  // nothing is stored in the browser and nothing is logged, in any case
  for (const stub of [local, session]) {
    for (const fn of Object.values(stub)) expect(fn).not.toHaveBeenCalled();
  }
  expect(idb.open).not.toHaveBeenCalled();
  expect(idb.deleteDatabase).not.toHaveBeenCalled();
  const logged = consoleSpies.filter((spy) => spy.mock.calls.length > 0).length;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  expect(logged).toBe(0);
});

describe('pdf on the web', () => {
  it('one GET on the web too', async () => {
    const privacy = marker();
    const spy = spyNetwork();
    const outcome = await pdf.fill(
      form,
      { ...EMPTY, name: privacy, address: `${privacy} Fixture Street` },
      { copies: 1, packetNotice: PACKET_NOTICE },
    );
    expect(outcome.kind).toBe('filled');
    expect(spy).toHaveBeenCalledTimes(1);
    const [input, init] = spy.mock.calls[0] ?? [];
    expect(input).toBe(form.file.url);
    expect(init).toEqual({ method: 'GET', credentials: 'omit' });
    expect(JSON.stringify(spy.mock.calls)).not.toContain(privacy);
    expect(subtle.digest).toHaveBeenCalledTimes(1);
    expect(subtle.digest.mock.calls[0]?.[0]).toBe('SHA-256');
  });

  it('a changed blank is not filled', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => {
        const changed = blank.slice();
        changed[20] = (changed[20] ?? 0) ^ 0xff;
        return Promise.resolve(new Response(changed, { status: 200 }));
      }),
    );
    await expect(
      pdf.fill(form, EMPTY, { copies: 1, packetNotice: PACKET_NOTICE }),
    ).resolves.toEqual({ kind: 'changed' });
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response(null, { status: 403 }))),
    );
    await expect(
      pdf.fill(form, EMPTY, { copies: 1, packetNotice: PACKET_NOTICE }),
    ).resolves.toEqual({ kind: 'download_failed' });
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it('the result is a blob in memory', async () => {
    const document = await filledDocument();
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    const blob = createObjectURL.mock.calls[0]?.[0];
    expect(blob).toBeInstanceOf(Blob);
    expect(blob?.type).toBe('application/pdf');
    expect(document.byteLength).toBe(blob?.size);
    expect(document.fileName).toBe('Fixture-Declaration-of-Candidacy.pdf');
    const filled = (
      await PDFDocument.load(new Uint8Array(await (blob as Blob).arrayBuffer()))
    ).getForm();
    expect(filled.getTextField('fixture_name').getText()).toBe('Fixture Runner');
  });

  it('a blob that cannot be made', async () => {
    createObjectURL.mockImplementation(() => {
      throw new Error('fixture blob failure');
    });
    spyNetwork();
    await expect(
      pdf.fill(form, EMPTY, { copies: 1, packetNotice: PACKET_NOTICE }),
    ).resolves.toEqual({ kind: 'failed', code: 'pdf.write_failed' });
  });

  it('preview and print open during the gesture', async () => {
    const document = await filledDocument();
    const preview = pdf.output(document, 'preview');
    expect(win.open).toHaveBeenCalledWith(BLOB_URL, '_blank', 'noopener');
    expect(win.open).toHaveBeenCalledTimes(1);
    const print = pdf.output(document, 'print');
    expect(win.open).toHaveBeenCalledTimes(2);
    expect(win.open).toHaveBeenLastCalledWith(BLOB_URL, '_blank', 'noopener');
    // a null answer (noopener) is not a failure
    await expect(preview).resolves.toBe('done');
    await expect(print).resolves.toBe('done');

    win.open.mockImplementationOnce(() => {
      throw new Error('fixture open failure');
    });
    await expect(pdf.output(document, 'preview')).resolves.toBe('failed');
  });

  it('download names the file', async () => {
    const document = await filledDocument();
    const answer = pdf.output(document, 'download');
    expect(anchors).toHaveLength(1);
    const anchor = anchors[0];
    expect(anchor?.href).toBe(BLOB_URL);
    expect(anchor?.download).toBe('Fixture-Declaration-of-Candidacy.pdf');
    expect(body.appendChild).toHaveBeenCalledWith(anchor);
    expect(anchor?.click).toHaveBeenCalledTimes(1);
    expect(anchor?.remove).toHaveBeenCalledTimes(1);
    await expect(answer).resolves.toBe('done');
  });

  it('the web does not share', async () => {
    expect(pdf.outputs).toEqual({ preview: true, share: false, print: true, download: true });
    const document = await filledDocument();
    await expect(pdf.output(document, 'share')).resolves.toBe('unsupported');
    expect(win.open).not.toHaveBeenCalled();
    await expect(
      pdf.output({ id: 'fixture-unknown', fileName: 'form.pdf', byteLength: 1 }, 'preview'),
    ).resolves.toBe('failed');
  });

  it('the web never remembers', async () => {
    expect(pdf.rememberSupported).toBe(false);
    await expect(pdf.remember({ ...EMPTY, name: marker() })).resolves.toBeUndefined();
    await expect(pdf.loadRemembered()).resolves.toBeNull();
    await expect(pdf.forgetRemembered()).resolves.toBeUndefined();
    // the stores recording nothing is checked after every case
  });

  it('discard revokes once', async () => {
    const document = await filledDocument();
    pdf.discard(document);
    pdf.discard(document);
    expect(revokeObjectURL).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith(BLOB_URL);
    await expect(pdf.output(document, 'preview')).resolves.toBe('failed');
  });
});
