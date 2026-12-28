import { PDFDocument } from '@cantoo/pdf-lib';
import { marker } from '@citizenrun/shared/testing';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';

import type * as Shared from '@/platform/shared';

import { REMEMBER_COUNT_KEY, rememberChunkKey } from './remember-codec';
import type * as NativeIndex from './index.native';
import type { FillableForm, FormFillValues, PdfDocumentHandle, PdfModule } from './types';

// The phone file in unit:mobile: expo-file-system, expo-crypto, expo-sharing, expo-print and
// expo-secure-store in memory; the filler and its PDF library real (the form is built here).

const CACHE = 'file:///fixture-cache';

const fsState = vi.hoisted(() => ({
  dirs: new Set<string>(),
  files: new Map<string, Uint8Array>(),
  deletedDirs: [] as string[],
  previewed: [] as string[],
  failWrite: false,
  failCreate: false,
}));

vi.mock('expo-file-system', () => {
  const root = 'file:///fixture-cache';
  type Part = string | { uri: string };
  const join = (parts: Part[]): string =>
    parts.map((part) => (typeof part === 'string' ? part : part.uri)).join('/');
  const parentOf = (uri: string): string => uri.slice(0, uri.lastIndexOf('/'));
  class Directory {
    readonly uri: string;
    constructor(...parts: Part[]) {
      this.uri = join(parts);
    }
    get exists(): boolean {
      return fsState.dirs.has(this.uri);
    }
    create(options?: { intermediates?: boolean }): void {
      if (this.exists) throw new Error('fixture: directory exists');
      if (options?.intermediates !== true && !fsState.dirs.has(parentOf(this.uri))) {
        throw new Error('fixture: no parent');
      }
      for (let uri = this.uri; uri.startsWith(root); uri = parentOf(uri)) {
        fsState.dirs.add(uri);
      }
    }
    delete(): void {
      if (!this.exists) throw new Error('fixture: no such directory');
      fsState.deletedDirs.push(this.uri);
      const inside = (uri: string) => uri === this.uri || uri.startsWith(`${this.uri}/`);
      for (const uri of [...fsState.dirs]) if (inside(uri)) fsState.dirs.delete(uri);
      for (const uri of [...fsState.files.keys()]) if (inside(uri)) fsState.files.delete(uri);
    }
  }
  class File {
    readonly uri: string;
    constructor(...parts: Part[]) {
      this.uri = join(parts);
    }
    get name(): string {
      return this.uri.slice(this.uri.lastIndexOf('/') + 1);
    }
    get exists(): boolean {
      return fsState.files.has(this.uri);
    }
    create(): void {
      if (fsState.failCreate) throw new Error('fixture create failure');
      if (this.exists) throw new Error('fixture: file exists');
      fsState.files.set(this.uri, new Uint8Array());
    }
    delete(): void {
      if (!this.exists) throw new Error('fixture: no such file');
      fsState.files.delete(this.uri);
    }
    write(content: Uint8Array): Promise<void> {
      if (fsState.failWrite) return Promise.reject(new Error('fixture write failure'));
      if (!fsState.dirs.has(parentOf(this.uri))) {
        return Promise.reject(new Error('fixture: no parent'));
      }
      fsState.files.set(this.uri, new Uint8Array(content));
      return Promise.resolve();
    }
    preview(): Promise<void> {
      fsState.previewed.push(this.uri);
      return Promise.resolve();
    }
  }
  return {
    Directory,
    File,
    Paths: { cache: { uri: root }, document: { uri: 'file:///fixture-documents' } },
  };
});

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
await vi.importActual('./index.native');

vi.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  digest: (algorithm: string, data: BufferSource) =>
    globalThis.crypto.subtle.digest(algorithm, data),
}));

const sharing = vi.hoisted(() => ({ shareAsync: vi.fn() }));
vi.mock('expo-sharing', () => ({ shareAsync: sharing.shareAsync }));
const printing = vi.hoisted(() => ({ printAsync: vi.fn() }));
vi.mock('expo-print', () => ({ printAsync: printing.printAsync }));
vi.mock('react-native', () => ({ Platform: { OS: 'ios', Version: '18.0' } }));

// expo-secure-store as an in-memory map that records each call with its options; `failOn` makes
// the n-th call of a kind throw, `failAll` every one.
type StoreOptions = { keychainAccessible?: number };
type StoreCall = { op: 'get' | 'set' | 'delete'; key: string; options: StoreOptions | undefined };
const secure = vi.hoisted(() => {
  const WHEN_UNLOCKED_THIS_DEVICE_ONLY = 4; // a fixture value: the real constant comes from the native module
  const values = new Map<string, string>();
  const calls: StoreCall[] = [];
  const failOn = { get: 0, set: 0, delete: 0 };
  const failAll = { get: false, set: false, delete: false };
  const seen = { get: 0, set: 0, delete: 0 };
  /** Asked before each write is done, so a case can hold one back. */
  const state: { gate: ((key: string) => Promise<void> | null) | null } = { gate: null };
  function record(op: StoreCall['op'], key: string, options: StoreOptions | undefined): void {
    calls.push({ op, key, options });
    seen[op] += 1;
    if (failAll[op] || failOn[op] === seen[op]) {
      throw new Error('fixture keychain failure');
    }
  }
  return {
    WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    get gate() {
      return state.gate;
    },
    set gate(next) {
      state.gate = next;
    },
    values,
    calls,
    failOn,
    failAll,
    seen,
    // a throw inside the executor rejects the promise, as the native module's failure does
    getItemAsync: (key: string, options?: StoreOptions): Promise<string | null> =>
      new Promise((resolve) => {
        record('get', key, options);
        resolve(values.get(key) ?? null);
      }),
    setItemAsync: (key: string, value: string, options?: StoreOptions): Promise<void> =>
      new Promise((resolve) => {
        record('set', key, options);
        const write = (): void => {
          values.set(key, value);
          resolve();
        };
        const held = state.gate?.(key) ?? null;
        if (held === null) write();
        else void held.then(write);
      }),
    deleteItemAsync: (key: string, options?: StoreOptions): Promise<void> =>
      new Promise((resolve) => {
        record('delete', key, options);
        values.delete(key);
        resolve();
      }),
  };
});
vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: secure.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  getItemAsync: secure.getItemAsync,
  setItemAsync: secure.setItemAsync,
  deleteItemAsync: secure.deleteItemAsync,
}));

const FORM_ID = '0195d2c4-0000-7000-8000-0000000000f1';
const SECURE = { keychainAccessible: secure.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const PACKET_NOTICE = 'Fixture packet line.';
const CONSOLE_METHODS = ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const;
const EMPTY: FormFillValues = {
  name: null,
  address: null,
  office: null,
  district: null,
  election_date: null,
  party: null,
};

type Deferred<T> = { promise: Promise<T>; resolve: (value: T) => void };

function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const OWNER = '01890000-0000-7000-8000-000000004001';
const OTHER = '01890000-0000-7000-8000-000000004002';

/** The person who is here. */
let person: string | null = OWNER;
/** Moves the session on, in the module graph of the case. */
let nextSession: () => void = () => undefined;

async function sayWhoIsHere(): Promise<void> {
  const generation = await import('@/lib/session-generation');
  nextSession = generation.advanceSession;
  generation.readSessionPersonWith(() =>
    person === null ? null : { id: person, signedInAt: '2027-03-10T12:00:00.000Z' },
  );
}

/** The module of the next process: nothing of this one is in its memory. */
async function restart(): Promise<PdfModule> {
  vi.resetModules();
  await sayWhoIsHere();
  return (await vi.importActual<typeof NativeIndex>('./index.native')).pdf;
}

let shared: typeof Shared;
let blank: Uint8Array;
let form: FillableForm;
let pdf: PdfModule;
let consoleSpies: MockInstance[] = [];
let constructedXhr = 0;

/** Stands in for XMLHttpRequest: constructing it counts and throws. */
function ThrowingXhr(): never {
  constructedXhr += 1;
  throw new Error('fixture: XMLHttpRequest is not allowed');
}

beforeAll(async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  const pdfForm = doc.getForm();
  const name = pdfForm.createTextField('fixture_name');
  name.setMaxLength(40);
  name.addToPage(page, { x: 72, y: 700, width: 300, height: 20 });
  const address = pdfForm.createTextField('fixture_address');
  address.addToPage(page, { x: 72, y: 660, width: 300, height: 20 });
  blank = await doc.save();
  const digest = await crypto.subtle.digest('SHA-256', blank.slice());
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

/** The network spy: answers the given bytes, or a status, or a rejection. */
function spyNetwork(answer: Uint8Array | number | 'reject' = blank) {
  const spy = vi.fn((_input: unknown, _init?: RequestInit): Promise<Response> => {
    if (answer === 'reject') return Promise.reject(new TypeError('fixture network failure'));
    if (typeof answer === 'number') return Promise.resolve(new Response(null, { status: answer }));
    return Promise.resolve(new Response(answer.slice(), { status: 200 }));
  });
  vi.stubGlobal('fetch', spy);
  vi.stubGlobal('XMLHttpRequest', ThrowingXhr);
  return spy;
}

function pdfFiles(): string[] {
  return [...fsState.files.keys()].filter((uri) => uri.startsWith(`${CACHE}/pdf/`));
}

async function filledDocument(values: FormFillValues = { ...EMPTY, name: 'Fixture Runner' }) {
  spyNetwork();
  const outcome = await pdf.fill(form, values, { copies: 1, packetNotice: PACKET_NOTICE });
  if (outcome.kind !== 'filled') throw new Error(`fixture: fill answered ${outcome.kind}`);
  return outcome.document;
}

function storedPdfKeys(): string[] {
  return [...secure.values.keys()].filter((key) => key.startsWith('pdf.details.'));
}

beforeEach(async () => {
  fsState.dirs = new Set([CACHE]);
  fsState.files = new Map();
  fsState.deletedDirs = [];
  fsState.previewed = [];
  fsState.failWrite = false;
  fsState.failCreate = false;
  person = OWNER;
  secure.gate = null;
  secure.values.clear();
  secure.calls.length = 0;
  for (const op of ['get', 'set', 'delete'] as const) {
    secure.failOn[op] = 0;
    secure.failAll[op] = false;
    secure.seen[op] = 0;
  }
  sharing.shareAsync.mockReset().mockResolvedValue(undefined);
  printing.printAsync.mockReset().mockResolvedValue(undefined);
  constructedXhr = 0;
  consoleSpies = CONSOLE_METHODS.map((method) => vi.spyOn(console, method));
  vi.resetModules();
  await sayWhoIsHere();
  pdf = (await vi.importActual<typeof NativeIndex>('./index.native')).pdf;
  shared = await vi.importActual<typeof Shared>('@/platform/shared');
});

afterEach(() => {
  vi.unstubAllGlobals();
  // nothing is logged, in any case of this file
  const logged = consoleSpies.filter((spy) => spy.mock.calls.length > 0).length;
  vi.restoreAllMocks();
  expect(logged).toBe(0);
});

describe('pdf on phones', () => {
  it('one GET with nothing typed in it', async () => {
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
    expect(init?.body).toBeUndefined();
    expect(init?.headers).toBeUndefined();
    expect(JSON.stringify(spy.mock.calls)).not.toContain(privacy);
    expect(constructedXhr).toBe(0);
    expect(secure.calls).toEqual([]);
    if (outcome.kind === 'filled') {
      expect(outcome.document.fileName).toBe('Fixture-Declaration-of-Candidacy.pdf');
      expect(JSON.stringify(outcome)).not.toContain(privacy);
    }
  });

  it('the filled form holds the values', async () => {
    const privacy = marker();
    const document = await filledDocument({
      ...EMPTY,
      name: privacy,
      address: '100 Fixture Street, Alder, ZZ 00000',
    });
    const files = pdfFiles();
    expect(files).toHaveLength(1);
    const written = fsState.files.get(files[0] ?? '');
    expect(written?.byteLength).toBe(document.byteLength);
    expect(files[0]).toBe(`${CACHE}/pdf/${document.id}/Fixture-Declaration-of-Candidacy.pdf`);
    const filled = (await PDFDocument.load(written ?? new Uint8Array())).getForm();
    expect(filled.getTextField('fixture_name').getText()).toBe(privacy);
    expect(filled.getTextField('fixture_address').getText()).toBe(
      '100 Fixture Street, Alder, ZZ 00000',
    );
  });

  it('a changed blank is not filled', async () => {
    const changed = blank.slice();
    const last = changed.length - 10;
    changed[last] = (changed[last] ?? 0) ^ 0xff;
    spyNetwork(changed);
    await expect(
      pdf.fill(
        form,
        { ...EMPTY, name: 'Fixture Runner' },
        { copies: 1, packetNotice: PACKET_NOTICE },
      ),
    ).resolves.toEqual({ kind: 'changed' });
    expect(pdfFiles()).toEqual([]);
    expect(fsState.dirs.has(`${CACHE}/pdf`)).toBe(false);
  });

  it('a hash in capitals still matches', async () => {
    spyNetwork();
    const outcome = await pdf.fill({ ...form, sha256: form.sha256.toUpperCase() }, EMPTY, {
      copies: 1,
      packetNotice: PACKET_NOTICE,
    });
    expect(outcome.kind).toBe('filled');
  });

  it('download failures', async () => {
    spyNetwork(404);
    await expect(
      pdf.fill(form, EMPTY, { copies: 1, packetNotice: PACKET_NOTICE }),
    ).resolves.toEqual({ kind: 'download_failed' });
    spyNetwork('reject');
    await expect(
      pdf.fill(form, EMPTY, { copies: 1, packetNotice: PACKET_NOTICE }),
    ).resolves.toEqual({ kind: 'download_failed' });
    expect(pdfFiles()).toEqual([]);
  });

  it('a value too long blocks', async () => {
    spyNetwork();
    await expect(
      pdf.fill(
        form,
        { ...EMPTY, name: 'n'.repeat(41) },
        { copies: 1, packetNotice: PACKET_NOTICE },
      ),
    ).resolves.toEqual({ kind: 'value_too_long', source: 'name', maxLength: 40 });
    expect(pdfFiles()).toEqual([]);
  });

  it('a filler failure', async () => {
    spyNetwork();
    await expect(
      pdf.fill(form, EMPTY, { copies: 0, packetNotice: PACKET_NOTICE }),
    ).resolves.toEqual({ kind: 'failed', code: 'pdf.fill_failed' });
    await expect(pdf.fill(form, EMPTY, { copies: 1, packetNotice: '' })).resolves.toEqual({
      kind: 'failed',
      code: 'pdf.fill_failed',
    });
    expect(pdfFiles()).toEqual([]);
  });

  it('a write failure', async () => {
    spyNetwork();
    fsState.failWrite = true;
    await expect(
      pdf.fill(
        form,
        { ...EMPTY, name: 'Fixture Runner' },
        { copies: 1, packetNotice: PACKET_NOTICE },
      ),
    ).resolves.toEqual({ kind: 'failed', code: 'pdf.write_failed' });
    expect(pdfFiles()).toEqual([]);
    // the document's own directory was made and removed again
    expect(fsState.deletedDirs).toHaveLength(1);
    expect(fsState.deletedDirs[0]).toMatch(new RegExp(`^${CACHE}/pdf/[0-9a-f-]{36}$`));
    expect([...fsState.dirs].filter((uri) => uri.startsWith(`${CACHE}/pdf/`))).toEqual([]);
  });

  it('leftovers are cleared once', async () => {
    fsState.dirs.add(`${CACHE}/pdf`);
    fsState.dirs.add(`${CACHE}/pdf/old`);
    fsState.files.set(`${CACHE}/pdf/old/form.pdf`, new Uint8Array([1]));

    const first = await filledDocument();
    expect(fsState.files.has(`${CACHE}/pdf/old/form.pdf`)).toBe(false);
    expect(fsState.deletedDirs).toEqual([`${CACHE}/pdf`]);

    const second = await filledDocument();
    expect(fsState.deletedDirs).toEqual([`${CACHE}/pdf`]);
    expect(pdfFiles().sort()).toEqual(
      [
        `${CACHE}/pdf/${first.id}/Fixture-Declaration-of-Candidacy.pdf`,
        `${CACHE}/pdf/${second.id}/Fixture-Declaration-of-Candidacy.pdf`,
      ].sort(),
    );
    expect(first.id).not.toBe(second.id);
  });

  it('phone outputs', async () => {
    expect(pdf.outputs).toEqual({ preview: true, share: true, print: true, download: false });
    expect(pdf.rememberSupported).toBe(true);
    const document = await filledDocument();
    const uri = `${CACHE}/pdf/${document.id}/Fixture-Declaration-of-Candidacy.pdf`;

    await expect(pdf.output(document, 'preview')).resolves.toBe('done');
    expect(fsState.previewed).toEqual([uri]);

    await expect(pdf.output(document, 'share')).resolves.toBe('done');
    expect(sharing.shareAsync).toHaveBeenCalledWith(uri, {
      mimeType: 'application/pdf',
      UTI: 'com.adobe.pdf',
    });

    await expect(pdf.output(document, 'print')).resolves.toBe('done');
    expect(printing.printAsync).toHaveBeenCalledWith({ uri });

    await expect(pdf.output(document, 'download')).resolves.toBe('unsupported');

    sharing.shareAsync.mockRejectedValueOnce(new Error('fixture share failure'));
    await expect(pdf.output(document, 'share')).resolves.toBe('failed');

    printing.printAsync.mockRejectedValueOnce(
      Object.assign(new Error('Printing did not complete'), { code: 'ERR_PRINT_INCOMPLETE' }),
    );
    await expect(pdf.output(document, 'print')).resolves.toBe('cancelled');
    printing.printAsync.mockRejectedValueOnce(new Error('fixture print failure'));
    await expect(pdf.output(document, 'print')).resolves.toBe('failed');

    const unknown: PdfDocumentHandle = {
      id: 'fixture-unknown',
      fileName: 'form.pdf',
      byteLength: 1,
    };
    await expect(pdf.output(unknown, 'preview')).resolves.toBe('failed');
  });

  it('discard twice', async () => {
    const document = await filledDocument();
    expect(pdfFiles()).toHaveLength(1);
    pdf.discard(document);
    expect(() => {
      pdf.discard(document);
    }).not.toThrow();
    expect(fsState.deletedDirs).toEqual([`${CACHE}/pdf/${document.id}`]);
    expect(pdfFiles()).toEqual([]);
    await expect(pdf.output(document, 'preview')).resolves.toBe('failed');
  });

  it('remember on this device', async () => {
    const values: FormFillValues = {
      ...EMPTY,
      name: 'Fixture Runner',
      address: 'a'.repeat(1700),
      election_date: '2027-11-02',
    };
    await pdf.remember(values);
    const sets = secure.calls.filter((call) => call.op === 'set');
    const count = sets.length - 1;
    expect(count).toBeGreaterThan(1);
    expect(sets.map((call) => call.key)).toEqual([
      ...Array.from({ length: count }, (_, index) => rememberChunkKey(index)),
      REMEMBER_COUNT_KEY,
    ]);
    expect(secure.values.get(REMEMBER_COUNT_KEY)).toBe(String(count));
    for (const call of secure.calls) {
      expect(call.options).toEqual(SECURE);
    }
    const encoder = new TextEncoder();
    for (const value of secure.values.values()) {
      expect(encoder.encode(value).byteLength).toBeLessThanOrEqual(2000);
    }
    await expect(pdf.loadRemembered()).resolves.toEqual(values);
    for (const call of secure.calls) {
      expect(call.options).toEqual(SECURE);
    }
  });

  it('nothing remembered', async () => {
    await expect(pdf.loadRemembered()).resolves.toBeNull();
    expect(secure.calls.filter((call) => call.op !== 'get')).toEqual([]);
  });

  it('remembering again replaces', async () => {
    const four: FormFillValues = { ...EMPTY, address: 'a'.repeat(1700) };
    await pdf.remember(four);
    expect(secure.values.get(REMEMBER_COUNT_KEY)).toBe('4');
    const one: FormFillValues = { ...EMPTY, name: 'Fixture Runner' };
    await pdf.remember(one);
    expect(storedPdfKeys().sort()).toEqual([REMEMBER_COUNT_KEY, rememberChunkKey(0)].sort());
    for (const index of [1, 2, 3]) {
      expect(secure.values.has(rememberChunkKey(index))).toBe(false);
    }
    await expect(pdf.loadRemembered()).resolves.toEqual(one);
  });

  it('a missing chunk forgets everything', async () => {
    await pdf.remember({ ...EMPTY, address: 'a'.repeat(1700) });
    secure.values.delete(rememberChunkKey(1));
    secure.calls.length = 0;
    await expect(pdf.loadRemembered()).resolves.toBeNull();
    expect(storedPdfKeys()).toEqual([]);
    const deleted = secure.calls.filter((call) => call.op === 'delete').map((call) => call.key);
    expect(deleted[0]).toBe(REMEMBER_COUNT_KEY);
    expect(deleted).toHaveLength(101);
  });

  it('unreadable details forget everything', async () => {
    const valid = JSON.stringify({ owner: OWNER, ...EMPTY });
    const cases: Record<string, string>[] = [
      { [REMEMBER_COUNT_KEY]: 'x', [rememberChunkKey(0)]: valid },
      { [REMEMBER_COUNT_KEY]: '101', [rememberChunkKey(0)]: valid },
      { [REMEMBER_COUNT_KEY]: '0' },
      { [REMEMBER_COUNT_KEY]: '1', [rememberChunkKey(0)]: '{"name":' },
      {
        [REMEMBER_COUNT_KEY]: '1',
        [rememberChunkKey(0)]: JSON.stringify({ owner: OWNER, ...EMPTY, extra: null }),
      },
      // an earlier version named nobody
      { [REMEMBER_COUNT_KEY]: '1', [rememberChunkKey(0)]: JSON.stringify(EMPTY) },
    ];
    for (const stored of cases) {
      secure.values.clear();
      for (const [key, value] of Object.entries(stored)) secure.values.set(key, value);
      await expect(pdf.loadRemembered()).resolves.toBeNull();
      expect(storedPdfKeys()).toEqual([]);
    }
    // a read that throws forgets too
    secure.values.set(REMEMBER_COUNT_KEY, '1');
    secure.values.set(rememberChunkKey(0), valid);
    secure.failAll.get = true;
    await expect(pdf.loadRemembered()).resolves.toBeNull();
    expect(storedPdfKeys()).toEqual([]);
  });

  it('too much is refused', async () => {
    const values: FormFillValues = {
      ...EMPTY,
      name: 'n'.repeat(2000),
      address: 'a'.repeat(49_000),
    };
    const error = await pdf.remember(values).then(
      () => null,
      (reason: unknown) => reason,
    );
    // a PlatformError of the freshly loaded module graph
    expect(error).toMatchObject({
      name: 'PlatformError',
      module: 'pdf',
      code: 'pdf.remember_failed',
    });
    expect(error).toBeInstanceOf(shared.PlatformError);
    expect(secure.calls.some((call) => call.op === 'set')).toBe(false);
    expect(secure.values.has(REMEMBER_COUNT_KEY)).toBe(false);
  });

  it('invalid values are refused', async () => {
    const values = { ...EMPTY, extra: 'x' } as unknown as FormFillValues;
    await expect(pdf.remember(values)).rejects.toMatchObject({ code: 'pdf.remember_failed' });
    expect(secure.calls).toEqual([]);
  });

  it('a failed store leaves nothing', async () => {
    secure.failOn.set = 2;
    const error = await pdf.remember({ ...EMPTY, address: 'a'.repeat(1700) }).then(
      () => null,
      (reason: unknown) => reason,
    );
    expect(error).toMatchObject({ name: 'PlatformError', code: 'pdf.remember_failed' });
    expect(String(error)).not.toContain('fixture keychain failure');
    expect(storedPdfKeys()).toEqual([]);
  });

  it('forget never rejects', async () => {
    secure.failAll.delete = true;
    await expect(pdf.forgetRemembered()).resolves.toBeUndefined();
    const deleted = secure.calls.filter((call) => call.op === 'delete');
    expect(deleted).toHaveLength(101);
    expect(deleted[0]?.key).toBe(REMEMBER_COUNT_KEY);
    expect(deleted.map((call) => call.key).slice(1)).toEqual(
      Array.from({ length: 100 }, (_, index) => rememberChunkKey(index)),
    );
    for (const call of deleted) expect(call.options).toEqual(SECURE);
  });

  const LONG: FormFillValues = { ...EMPTY, name: 'Fixture Runner', address: 'a'.repeat(1700) };
  const MARK = 'file:///fixture-documents/pdf-details-unfinished-v1';

  function deletes(): number {
    return secure.calls.filter((call) => call.op === 'delete').length;
  }

  function stored(): string {
    return [...secure.values.values()].join('');
  }

  it('forgetting while a save is under way is final, wherever the save stands', async () => {
    // Four chunks and the count: the save is held back at each of them in turn.
    for (const at of [0, 1, 2, 3, REMEMBER_COUNT_KEY]) {
      for (const how of ['forget', 'next session'] as const) {
        const held = deferred<null>();
        const reached = deferred<null>();
        const key = typeof at === 'number' ? rememberChunkKey(at) : at;
        secure.gate = (asked) => {
          if (asked !== key) return null;
          reached.resolve(null);
          return held.promise.then(() => undefined);
        };
        const saving = pdf.remember(LONG).then(
          () => 'stored',
          () => 'refused',
        );
        await reached.promise;
        if (how === 'next session') nextSession();
        const forgotten = pdf.forgetRemembered();
        held.resolve(null);
        expect(await saving, `${key} ${how}`).toBe('refused');
        await forgotten;
        secure.gate = null;
        expect(stored(), `${key} ${how}`).toBe('');
        expect(pdf.isForgetPending()).toBe(false);
        await expect(pdf.loadRemembered()).resolves.toBeNull();
      }
    }
    // A save after that is a new one.
    await pdf.remember(LONG);
    await expect(pdf.loadRemembered()).resolves.toEqual(LONG);
  });

  it('a save that waited for its turn is refused once the session has moved on', async () => {
    const first = pdf.remember({ ...EMPTY, name: 'Fixture Runner' });
    const second = pdf.remember(LONG);
    nextSession();
    await expect(first).rejects.toMatchObject({ code: 'pdf.remember_failed' });
    await expect(second).rejects.toMatchObject({ code: 'pdf.remember_failed' });
    expect(stored()).toBe('');
  });

  it('what one person had remembered is not given to the next', async () => {
    await pdf.remember(LONG);
    person = null; // Me has not come yet
    await expect(pdf.loadRemembered()).resolves.toBeNull();
    person = OWNER;
    await expect(pdf.loadRemembered()).resolves.toEqual(LONG);
    person = OTHER;
    await expect(pdf.loadRemembered()).resolves.toBeNull();
    expect(stored()).toBe('');
    person = null;
    await expect(pdf.remember(LONG)).rejects.toMatchObject({ code: 'pdf.remember_failed' });
    expect(stored()).toBe('');
  });

  it('a removal that fails is known, blocks reading and is finished later', async () => {
    await pdf.remember(LONG);
    secure.failAll.delete = true;
    await pdf.forgetRemembered();
    expect(pdf.isForgetPending()).toBe(true);
    await expect(pdf.loadRemembered()).resolves.toBeNull();
    await expect(pdf.remember(LONG)).rejects.toMatchObject({ code: 'pdf.remember_failed' });

    // The app is closed and opened while the phone still refuses, then once more when it does not.
    const still = await restart();
    await still.tidy();
    expect(still.isForgetPending()).toBe(true);
    await expect(still.loadRemembered()).resolves.toBeNull();
    secure.failAll.delete = false;
    const later = await restart();
    await later.tidy();
    expect(later.isForgetPending()).toBe(false);
    expect(stored()).toBe('');
    await later.remember(LONG);
    await expect(later.loadRemembered()).resolves.toEqual(LONG);
  });

  it('a phone that can neither delete nor note it reads nothing in this process', async () => {
    await pdf.remember(LONG);
    secure.failAll.delete = true;
    fsState.failCreate = true;
    await pdf.forgetRemembered();
    expect(pdf.isForgetPending()).toBe(true);
    await expect(pdf.loadRemembered()).resolves.toBeNull();
  });

  it('a save cut short by the end of the process leaves nothing', async () => {
    const reached = deferred<null>();
    secure.gate = (key) => {
      if (key !== rememberChunkKey(2)) return null;
      reached.resolve(null);
      return new Promise(() => undefined);
    };
    void pdf.remember(LONG);
    await reached.promise;
    expect(stored()).toContain('Fixture Runner');
    expect(fsState.files.has(MARK)).toBe(true);
    secure.gate = null;
    const next = await restart();
    await next.tidy();
    expect(stored()).toBe('');
    expect(fsState.files.has(MARK)).toBe(false);
  });

  it('without room for the note nothing is stored', async () => {
    fsState.failCreate = true;
    await expect(pdf.remember(LONG)).rejects.toMatchObject({ code: 'pdf.remember_failed' });
    expect(secure.calls.some((call) => call.op === 'set')).toBe(false);
  });

  it('a save and a forget delete what is there and no more', async () => {
    await pdf.remember(LONG); // the first one looks at every key: it is not known what is there
    secure.calls.length = 0;
    await pdf.remember(LONG);
    expect(deletes()).toBe(1); // the count
    secure.calls.length = 0;
    await pdf.remember({ ...EMPTY, name: 'Fixture Runner' });
    expect(deletes()).toBe(4); // the count and the three chunks too many
    secure.calls.length = 0;
    await pdf.forgetRemembered();
    expect(deletes()).toBe(2);
    expect(stored()).toBe('');
  });

  it('text of many bytes comes back whole', async () => {
    const values: FormFillValues = { ...EMPTY, name: 'Zo\u00eb \u{1F5F3}'.repeat(300) };
    await pdf.remember(values);
    await expect((await restart()).loadRemembered()).resolves.toEqual(values);
  });

  it('a filled form an ended process left goes at the start', async () => {
    fsState.dirs.add(`${CACHE}/pdf`);
    fsState.dirs.add(`${CACHE}/pdf/old`);
    fsState.files.set(`${CACHE}/pdf/old/form.pdf`, new Uint8Array([1]));
    await pdf.tidy();
    expect(pdfFiles()).toEqual([]);
    expect(secure.calls).toEqual([]);
  });

  it('the end of a session removes the filled forms, one being printed once that is over', async () => {
    const printed = await filledDocument();
    await filledDocument();
    const window = deferred<null>();
    printing.printAsync.mockReturnValue(window.promise);
    const printingNow = pdf.output(printed, 'print');
    pdf.discardAll();
    expect(pdfFiles()).toEqual([`${CACHE}/pdf/${printed.id}/Fixture-Declaration-of-Candidacy.pdf`]);
    await expect(pdf.output(printed, 'share')).resolves.toBe('failed');
    window.resolve(null);
    await expect(printingNow).resolves.toBe('done');
    expect(pdfFiles()).toEqual([]);
  });

  it('a form that is still being filled when the session ends is not written', async () => {
    const network = spyNetwork();
    const answer = deferred<Response>();
    network.mockReturnValue(answer.promise);
    const filling = pdf.fill(
      form,
      { ...EMPTY, name: 'Fixture Runner' },
      { copies: 1, packetNotice: PACKET_NOTICE },
    );
    nextSession();
    answer.resolve(new Response(blank.slice(), { status: 200 }));
    await expect(filling).resolves.toEqual({ kind: 'failed', code: 'pdf.write_failed' });
    expect(pdfFiles()).toEqual([]);
  });

  it('nothing is logged', async () => {
    // the failing paths once more, with every console method watched by afterEach
    spyNetwork('reject');
    await pdf.fill(form, EMPTY, { copies: 1, packetNotice: PACKET_NOTICE });
    spyNetwork();
    fsState.failWrite = true;
    await pdf.fill(form, { ...EMPTY, name: marker() }, { copies: 1, packetNotice: PACKET_NOTICE });
    secure.failAll.set = true;
    await pdf.remember({ ...EMPTY, name: marker() }).catch(() => undefined);
    secure.failAll.get = true;
    await pdf.loadRemembered();
    for (const spy of consoleSpies) {
      expect(spy).not.toHaveBeenCalled();
    }
  });
});
