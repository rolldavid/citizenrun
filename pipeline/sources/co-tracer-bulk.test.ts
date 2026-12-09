import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { filingsRunContext, memoryBucket } from '../testing/filings.ts';
import {
  CO_TRACER_AUTOMATION_GRANTED,
  CO_TRACER_HEADERS,
  coTracerDataset,
  coTracerFileName,
  coTracerFileUrl,
  parseCoTracerFileName,
  readCoTracerZip,
  verifyCoTracerEdition,
} from './co-tracer-bulk.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'co-tracer-bulk');
const header = (kind: string) =>
  new Uint8Array(readFileSync(join(FIXTURES, `2026_${kind}Data.csv`)));

/** A ZIP built in memory from the fixture entries, each deflated as TRACER's are. */
function zip(entries: readonly { name: string; data: Uint8Array }[]): Uint8Array {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const stored = deflateRawSync(entry.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(stored.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, stored);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(stored.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += 30 + name.length + stored.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, directory, end]));
}

describe("Colorado TRACER's yearly files", () => {
  it('never requests the host while its terms refuse automation', () => {
    expect(CO_TRACER_AUTOMATION_GRANTED).toBe(false);
  });

  it('names, addresses and datasets each year and kind', () => {
    expect(coTracerFileName(2026, 'Loan')).toBe('2026_LoanData.csv.zip');
    expect(parseCoTracerFileName('2024_ContributionData.csv.zip')).toEqual({
      year: 2024,
      kind: 'Contribution',
    });
    expect(parseCoTracerFileName('../2024_ContributionData.csv.zip')).toBeNull();
    expect(parseCoTracerFileName('DownloadDataFileKey.pdf')).toBeNull();
    expect(coTracerFileUrl(2025, 'Expenditure')).toBe(
      'https://tracer.sos.colorado.gov/PublicSite/Docs/BulkDataDownloads/2025_ExpenditureData.csv.zip',
    );
    expect(coTracerDataset('Contribution')).toBe('co-tracer-contribution');
  });

  it('a saved ZIP with the expected header passes, for each kind', () => {
    for (const kind of ['Contribution', 'Expenditure', 'Loan'] as const) {
      const name = `2026_${kind}Data.csv.zip`;
      const read = readCoTracerZip(
        zip([{ name: `2026_${kind}Data.csv`, data: header(kind) }]),
        name,
      );
      expect(read).toEqual({
        ok: true,
        year: 2026,
        kind,
        entries: [`2026_${kind}Data.csv`],
        header: CO_TRACER_HEADERS[kind],
      });
    }
  });

  it('a ZIP with an extra executable entry is listed and refused, and nothing is extracted', () => {
    const marker = new TextEncoder().encode('#!/bin/sh\necho ran\n');
    const bytes = zip([
      { name: '2026_LoanData.csv', data: header('Loan') },
      { name: 'setup.exe', data: marker },
    ]);
    const read = readCoTracerZip(bytes, '2026_LoanData.csv.zip');
    expect(read).toEqual({
      ok: false,
      reason: 'unexpected_entries',
      entries: ['2026_LoanData.csv', 'setup.exe'],
    });
  });

  it('a wrong header fails, and so does a name that is not TRACER’s', () => {
    const swapped = zip([{ name: '2026_LoanData.csv', data: header('Contribution') }]);
    expect(readCoTracerZip(swapped, '2026_LoanData.csv.zip')).toMatchObject({
      ok: false,
      reason: 'header_changed',
    });
    const good = zip([{ name: '2026_LoanData.csv', data: header('Loan') }]);
    expect(readCoTracerZip(good, 'loans.zip')).toMatchObject({ ok: false, reason: 'bad_name' });
    expect(readCoTracerZip(header('Loan'), '2026_LoanData.csv.zip')).toMatchObject({
      ok: false,
      reason: 'not_zip',
    });
  });

  it('verifies a stored edition, and reads null when none is stored', async () => {
    const bucket = memoryBucket();
    const run = filingsRunContext({ bucket, now: '2026-12-09T20:00:00.000Z' });
    expect(await verifyCoTracerEdition(run, 2026, 'Loan')).toBeNull();
    await bucket.putBytes(
      'datasets/co-tracer-loan/2026/2026_LoanData.csv.zip',
      zip([{ name: '2026_LoanData.csv', data: header('Loan') }]),
      'application/octet-stream',
    );
    await bucket.putBytes(
      'datasets/co-tracer-loan/2026/_edition.json',
      new TextEncoder().encode(
        JSON.stringify({
          dataset: 'co-tracer-loan',
          edition: '2026',
          downloaded_on: '2026-12-06',
          source_url:
            'https://tracer.sos.colorado.gov/PublicSite/Docs/BulkDataDownloads/2026_LoanData.csv.zip',
          seeded: true,
          files: [
            {
              name: '2026_LoanData.csv.zip',
              url: null,
              sha256: '0'.repeat(64),
              bytes: 1,
              etag: null,
              last_modified: null,
            },
          ],
        }),
      ),
      'application/json',
    );
    expect(await verifyCoTracerEdition(run, 2026, 'Loan')).toMatchObject({ ok: true });
  });
});
