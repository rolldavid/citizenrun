import { deflateRawSync } from 'node:zlib';
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { DataBucket } from '../bucket.ts';
import {
  ZIP_MAX_ENTRIES,
  binKey,
  checkUntrusted,
  declaredKind,
  hasVoterFileColumn,
  listZip,
  sniffKind,
  storeUntrusted,
} from './untrusted.ts';

type ZipFixtureEntry = {
  readonly name: string;
  readonly data?: Uint8Array;
  readonly deflate?: boolean;
  /** The uncompressed size the central directory claims, when not the data's own. */
  readonly claimedSize?: number;
};

/** A minimal ZIP built in memory: local headers, the central directory and its end record. */
function zipFixture(entries: readonly ZipFixtureEntry[]): Uint8Array {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const raw = Buffer.from(entry.data ?? new Uint8Array(0));
    const stored = entry.deflate === true ? deflateRawSync(raw) : raw;
    const method = entry.deflate === true ? 8 : 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(stored.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, stored);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(stored.length, 20);
    central.writeUInt32LE(entry.claimedSize ?? raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += 30 + name.length + stored.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Math.min(entries.length, 0xffff), 8);
  end.writeUInt16LE(Math.min(entries.length, 0xffff), 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, directory, end]));
}

const text = (value: string) => new Uint8Array(Buffer.from(value, 'utf8'));
const PDF = text('%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n');
const KEY = 'collected/fixture-source/20261201T120000Z.csv';

async function keys(bucket: DataBucket): Promise<string[]> {
  const out: string[] = [];
  for await (const info of bucket.list('')) {
    out.push(info.key);
  }
  return out.sort();
}

async function xlsxFixture(header: readonly string[]): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Fixture');
  sheet.addRow([...header]);
  sheet.addRow(header.map((_cell, index) => `fixture ${String(index)}`));
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}

describe('ZIP listing without extraction', () => {
  it(`a ZIP of ${String(ZIP_MAX_ENTRIES + 1)} entries is refused`, () => {
    const entries = Array.from({ length: ZIP_MAX_ENTRIES + 1 }, (_v, index) => ({
      name: `f${String(index)}.txt`,
    }));
    const zip = zipFixture(entries);
    expect(listZip(zip)?.entries).toBe(ZIP_MAX_ENTRIES + 1);
    expect(checkUntrusted(zip, 'zip')).toEqual({ action: 'refuse', reason: 'zip_entries' });
    // At the limit it is kept.
    const atLimit = zipFixture(entries.slice(0, ZIP_MAX_ENTRIES));
    expect(checkUntrusted(atLimit, 'zip')).toMatchObject({ action: 'store', sniffed: 'zip' });
  });

  it('a ZIP whose entries would expand more than 20 times is refused', () => {
    const zip = zipFixture([{ name: 'a.csv', data: text('a,b\n'), claimedSize: 10_000_000 }]);
    expect(checkUntrusted(zip, 'zip')).toEqual({ action: 'refuse', reason: 'zip_ratio' });
  });

  it('bytes that start like a ZIP but have no directory are refused', () => {
    const broken = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4]);
    expect(checkUntrusted(broken, 'zip')).toEqual({ action: 'refuse', reason: 'zip_unreadable' });
  });
});

describe('types by magic bytes', () => {
  it('reads the kind from the bytes, not the name or the declared type', async () => {
    expect(sniffKind(PDF)).toBe('pdf');
    expect(sniffKind(zipFixture([{ name: 'a.txt' }]))).toBe('zip');
    expect(sniffKind(await xlsxFixture(['Name', 'Office']))).toBe('xlsx');
    expect(sniffKind(new Uint8Array([0x1f, 0x8b, 8, 0]))).toBe('gzip');
    expect(sniffKind(text('\uFEFF  [{"a":1}]'))).toBe('json');
    expect(sniffKind(text('<!DOCTYPE html><html></html>'))).toBe('html');
    expect(sniffKind(text('name,office\nA,B\n'))).toBe('text');
    expect(sniffKind(new Uint8Array([0, 1, 2, 3]))).toBe('binary');
  });

  it('the declared kind is the content type, else the key extension', () => {
    expect(declaredKind('text/csv; charset=utf-8', 'a/b.bin')).toBe('csv');
    expect(declaredKind(null, 'a/b.xlsx')).toBe('xlsx');
    expect(declaredKind('application/octet-stream', 'a/b')).toBeNull();
  });

  it('a PDF declared as CSV is stored as bin and logged, never as a CSV', async () => {
    const bucket = createMemoryBucket();
    const { log, lines } = captureLogger();
    const stored = await storeUntrusted(bucket, log, {
      key: KEY,
      bytes: PDF,
      contentType: 'text/csv',
      host: 'a.example.test',
    });
    expect(stored).toMatchObject({
      kind: 'stored',
      key: 'collected/fixture-source/20261201T120000Z.bin',
      contentType: 'application/octet-stream',
    });
    expect(await keys(bucket)).toEqual(['collected/fixture-source/20261201T120000Z.bin']);
    const mismatch = lines.find((line) => line.parsed.event === 'browser.type_mismatch');
    expect(mismatch?.parsed).toMatchObject({
      host: 'a.example.test',
      declared: 'csv',
      found: 'pdf',
    });
    expect(binKey('raw/filings/NC/x.csv')).toBe('raw/filings/NC/x.bin');
  });

  it('a CSV that is what it says is stored under its key with its type', async () => {
    const bucket = createMemoryBucket();
    const stored = await storeUntrusted(bucket, captureLogger().log, {
      key: KEY,
      bytes: text('name,office\nFixture,Clerk\n'),
      contentType: 'text/csv',
      host: 'a.example.test',
    });
    expect(stored).toMatchObject({ kind: 'stored', key: KEY, contentType: 'text/csv' });
    expect((await bucket.head(KEY))?.contentType).toBe('text/csv');
  });
});

describe('voter files are refused', () => {
  it('a CSV with a Voter ID column is refused and nothing is written', async () => {
    const bucket = createMemoryBucket();
    const { log, lines } = captureLogger();
    const body = 'Last Name,First Name,"Voter ID",Party\nFixture,Row,1,X\n';
    const stored = await storeUntrusted(bucket, log, {
      key: KEY,
      bytes: text(body),
      contentType: 'text/csv',
      host: 'a.example.test',
    });
    expect(stored).toEqual({ kind: 'refused', reason: 'voter_file' });
    expect(await keys(bucket)).toEqual([]);
    const refused = lines.filter((line) => line.parsed.event === 'browser.voter_file_refused');
    expect(refused.map((line) => line.parsed.host)).toEqual(['a.example.test']);
    // The log line never carries the body.
    expect(lines.some((line) => line.raw.includes('Fixture'))).toBe(false);
  });

  it('compares the columns case-insensitively, without punctuation', () => {
    for (const column of [
      'VOTER_ID',
      'voter-id',
      'SOS Voter ID',
      'Date of Birth',
      'DOB',
      'Birth.Date',
    ]) {
      expect(hasVoterFileColumn(['Name', column])).toBe(true);
    }
    expect(hasVoterFileColumn(['Name', 'Office', 'Adobe', 'Voter turnout'])).toBe(false);
  });

  it('reads a tab-separated header and a JSON array keys', () => {
    expect(checkUntrusted(text('Name\tDOB\nA\t1\n'), 'csv')).toEqual({
      action: 'refuse',
      reason: 'voter_file',
    });
    expect(checkUntrusted(text('[{"name":"Fixture","voter_id":1}]'), 'json')).toEqual({
      action: 'refuse',
      reason: 'voter_file',
    });
    expect(checkUntrusted(text('[{"name":"Fixture","office":"Clerk"}]'), 'json')).toMatchObject({
      action: 'store',
      mismatch: false,
    });
  });

  it("reads an XLSX's first row", async () => {
    expect(checkUntrusted(await xlsxFixture(['Name', 'Voter ID']), 'xlsx')).toEqual({
      action: 'refuse',
      reason: 'voter_file',
    });
    expect(checkUntrusted(await xlsxFixture(['Name', 'Office']), 'xlsx')).toMatchObject({
      action: 'store',
      sniffed: 'xlsx',
      mismatch: false,
    });
  });
});
