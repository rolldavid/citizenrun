import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  KS_BUDGET_COUNTIES_PER_NIGHT,
  KS_BUDGET_CRAWL_DELAY_MS,
  KS_BUDGET_FILES,
  KS_BUDGET_FILES_KEY,
  KS_BUDGETS_INDEX_URL,
  KS_BUDGET_YEARS,
  KS_COUNTIES,
  SOURCE_IDS,
  classifyKsBudgetFilename,
  classifyKsCemeteryStatute,
  extractPrintedKsBudgetYear,
  extractWorkbookEmbeddedImages,
  parseKsBudgetCountyFoldersHtml,
  parseKsBudgetDocumentText,
  parseKsBudgetYearFoldersHtml,
  parseKsCountyBudgetFolderHtml,
  readKsBudgetFiles,
  reconcileKsBudgetEntity,
  selectKsBudgetCountySlice,
} from './ks-budget-files.ts';

function buildMinimalZip(
  entries: readonly { readonly name: string; readonly data: Buffer }[],
): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const local = Buffer.alloc(30 + nameBuf.length + entry.data.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 8); // store method
    local.writeUInt32LE(entry.data.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(local, 30);
    entry.data.copy(local, 30 + nameBuf.length);
    locals.push(local);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 10);
    central.writeUInt32LE(entry.data.length, 20);
    central.writeUInt32LE(entry.data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centrals.push(central);

    offset += local.length;
  }

  const centralBlock = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBlock.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...locals, centralBlock, eocd]);
}

describe('ks-budget-files Kansas municipal budget reader', () => {
  it('classifies filenames, folder links, K.S.A. cemetery statutes, and printed page years', () => {
    expect(SOURCE_IDS).toEqual(['ks-budget-files']);
    expect(KS_BUDGET_FILES.key).toBe(KS_BUDGET_FILES_KEY);
    expect(KS_BUDGET_CRAWL_DELAY_MS).toBe(5_000);
    expect(KS_BUDGET_YEARS).toEqual([2027, 2026, 2025, 2024]);

    expect(classifyKsBudgetFilename('5 Popular Grove Cemetery District 2027.xlsx')).toEqual({
      fileKind: 'cemetery',
      entityName: 'Popular Grove Cemetery District',
      filenameYear: 2027,
    });
    expect(classifyKsBudgetFilename('3 Rock Creek Township Pottawatomie County 2026.xlsx')).toEqual(
      {
        fileKind: 'township',
        entityName: 'Rock Creek Township',
        filenameYear: 2026,
      },
    );
    expect(classifyKsBudgetFilename('1 Morris County 2027.xlsx').fileKind).toBe('county');
    expect(classifyKsBudgetFilename('2 Solomon City 2027.xlsx').fileKind).toBe('city');

    // Statute classifier + clerk typo handling
    expect(classifyKsCemeteryStatute('K.S.A. 17-1330')).toEqual({
      kind: 'elected',
      statute: '17-1330',
      clerkTypoNormalized: false,
    });
    expect(classifyKsCemeteryStatute('K.S.A. 17-330')).toEqual({
      kind: 'elected',
      statute: '17-1330',
      clerkTypoNormalized: true,
    });
    expect(classifyKsCemeteryStatute('K.S.A. 17-1344')).toEqual({
      kind: 'ex_officio_not_elected',
      statute: '17-1344',
    });
    expect(classifyKsCemeteryStatute('15-1015')).toEqual({
      kind: 'ex_officio_not_elected',
      statute: '15-1015',
    });
    expect(classifyKsCemeteryStatute('K.S.A. 17-1336a')).toEqual({
      kind: 'needs_review',
      statute: '17-1336a',
    });
    expect(classifyKsCemeteryStatute('')).toEqual({ kind: 'not_known', statute: null });

    // A file named 2026 can hold a 2023 paper: printed page year wins.
    expect(extractPrintedKsBudgetYear('Certificate For the Year 2023')).toBe(2023);

    const folderHtml = `
      <a href="/browse/files/abc123/download">5 Sample Cemetery District 2027</a>
      <a href="/browse/files/def456/download">3 Rock Creek Township 2026</a>
    `;
    const entries = parseKsCountyBudgetFolderHtml(folderHtml, 'Morris County');
    expect(entries).toHaveLength(2);
    expect(entries[0]?.county).toBe('Morris');
  });

  it('extracts embedded signature images from xlsx workbooks and detects locked OLE2 files', () => {
    const fakePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const zip = buildMinimalZip([
      { name: 'xl/media/image1.png', data: fakePng },
      { name: 'xl/media/scan2.tif', data: Buffer.from('II*\0', 'latin1') },
    ]);
    const extracted = extractWorkbookEmbeddedImages(zip);
    expect(extracted.locked).toBe(false);
    expect(extracted.images.map((i) => i.extension)).toEqual(['png', 'tif']);

    const lockedOle2 = Buffer.concat([
      Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
      Buffer.from('EncryptedPackage', 'latin1'),
    ]);
    expect(extractWorkbookEmbeddedImages(lockedOle2).locked).toBe(true);
  });

  it('enforces two-paper full-name corroboration, excludes clerks/preparers/attendees, separates cemetery treasurer, and holds overflows', () => {
    const url2025 = 'https://admin.ks.gov/browse/files/cem25/download';
    const url2027 = 'https://admin.ks.gov/browse/files/cem27/download';

    const paper2025 = parseKsBudgetDocumentText(
      [
        'For the Year 2025',
        'K.S.A. 17-1330',
        'Certificate — Governing Body',
        'President: Avery Vance',
        'Board Member: Jordan Mercer',
        'Board Member: Elena Brooks',
        'Treasurer: Samira Patel',
        'County Clerk: Liam Hargrove',
        'Prepared by CPA: Tessa Whitfield',
        'Attending budget meeting: Caleb Morales',
      ].join('\n'),
      {
        fileKind: 'cemetery',
        county: 'Republic',
        entityName: 'Sample Grove Cemetery District 18',
        filenameYear: 2025,
        sourceUrl: url2025,
        typed: false,
      },
    );

    // Handwritten 2027 paper confirms Avery Vance & Jordan Mercer, introduces a spouse sharing
    // Elena Brooks's surname ("Devon Brooks") who must NOT match Elena Brooks on surname alone!
    const paper2027 = parseKsBudgetDocumentText(
      [
        'For the Year 2027',
        'K.S.A. 17-1330',
        'Certificate — Governing Body',
        'President: Avery Vance',
        'Board Member: Jordan Mercer',
        'Board Member: Devon Brooks',
        'County Commissioner: Hannah Lindholm',
      ].join('\n'),
      {
        fileKind: 'cemetery',
        county: 'Republic',
        entityName: 'Sample Grove Cemetery District 18',
        filenameYear: 2027,
        sourceUrl: url2027,
        typed: false,
      },
    );

    const reconciled = reconcileKsBudgetEntity({
      fileKind: 'cemetery',
      county: 'Republic',
      entityName: 'Sample Grove Cemetery District 18',
      papers: [paper2025, paper2027],
      today: '2026-12-30',
    });

    expect(reconciled.status).toBe('seated');
    expect(reconciled.rows.map((r) => r.holder?.full).sort()).toEqual([
      'Avery Vance',
      'Jordan Mercer',
    ]);
    // Single-reading handwritten names (Elena Brooks, Devon Brooks) are held, never merged on surname!
    expect(reconciled.heldSingleReadings.map((h) => h.holder.full).sort()).toEqual([
      'Devon Brooks',
      'Elena Brooks',
    ]);
    // Cemetery treasurer is recorded as officer, not a board seat.
    expect(reconciled.officerOnlyRows.map((o) => o.holder.full)).toEqual(['Samira Patel']);
    // 5-seat board with 2 seated names reports 3 unnamedChairs (never "vacant").
    expect(reconciled.unnamedChairs).toBe(3);

    // Ex-officio cemetery board (K.S.A. 17-1344) is NOT seated as elected.
    const exOfficioPaper = parseKsBudgetDocumentText(
      'For the Year 2027\nK.S.A. 17-1344\nPresident: Avery Vance',
      {
        fileKind: 'cemetery',
        county: 'Meade',
        entityName: 'Sample ExOfficio Cemetery',
        filenameYear: 2027,
        sourceUrl: url2027,
        typed: true,
      },
    );
    expect(
      reconcileKsBudgetEntity({
        fileKind: 'cemetery',
        county: 'Meade',
        entityName: 'Sample ExOfficio Cemetery',
        papers: [exOfficioPaper],
        today: '2026-12-30',
      }).status,
    ).toBe('ex_officio_not_elected');

    // Overflow board (7 signers for 5 seats) is HELD.
    const overflowPaper = parseKsBudgetDocumentText(
      [
        'For the Year 2027',
        'K.S.A. 17-1330',
        'Roll Call Vote',
        'Avery Vance - Yes',
        'Jordan Mercer - Yes',
        'Elena Brooks - Yes',
        'Devon Caldwell - Yes',
        'Nadia Okafor - Yes',
        'Liam Hargrove - Yes',
        'Tessa Whitfield - Yes',
      ].join('\n'),
      {
        fileKind: 'cemetery',
        county: 'Marion',
        entityName: 'Sample Overflow Cemetery',
        filenameYear: 2027,
        sourceUrl: url2027,
        typed: true,
      },
    );
    expect(
      reconcileKsBudgetEntity({
        fileKind: 'cemetery',
        county: 'Marion',
        entityName: 'Sample Overflow Cemetery',
        papers: [overflowPaper],
        today: '2026-12-30',
        expectedSeats: 5,
      }).status,
    ).toBe('held_overflow');
  });

  it('deduces untitled township officers, rejects 2026 city papers, and enforces 5-second crawl pacing', async () => {
    const twpPaper = parseKsBudgetDocumentText(
      [
        'For the Year 2026',
        'Certificate — Governing Body',
        'Trustee: Avery Vance',
        'Treasurer: Jordan Mercer',
        'Elena Brooks',
      ].join('\n'),
      {
        fileKind: 'township',
        county: 'Pottawatomie',
        entityName: 'Rock Creek Township',
        filenameYear: 2026,
        sourceUrl: 'https://admin.ks.gov/browse/files/rc26/download',
        typed: true,
      },
    );
    const twp = reconcileKsBudgetEntity({
      fileKind: 'township',
      county: 'Pottawatomie',
      entityName: 'Rock Creek Township',
      papers: [twpPaper],
      today: '2026-12-30',
    });
    expect(twp.status).toBe('seated');
    expect(twp.rows.find((r) => r.holder?.full === 'Elena Brooks')?.officeTitle).toBe(
      'Township Clerk',
    );

    const city2026 = parseKsBudgetDocumentText(
      'For the Year 2026\nRoll Call Vote\nMayor Avery Vance - Yes',
      {
        fileKind: 'city',
        county: 'Dickinson',
        entityName: 'Solomon',
        filenameYear: 2026,
        sourceUrl: 'https://admin.ks.gov/browse/files/sol26/download',
        typed: true,
      },
    );
    expect(
      reconcileKsBudgetEntity({
        fileKind: 'city',
        county: 'Dickinson',
        entityName: 'Solomon',
        papers: [city2026],
        today: '2026-12-30',
      }).status,
    ).toBe('stale_city_paper');

    // End-to-end pacing test with 2 files (verifies 5,000 ms delay between requests).
    const bucket = createMemoryBucket();
    const base = fakeFetcher(bucket, {});
    const delays: number[] = [];
    const zip1 = buildMinimalZip([
      { name: 'xl/media/page1.png', data: Buffer.from([0x89, 0x50, 0x4e, 0x47]) },
    ]);
    const fetcher: Fetcher = {
      ...base,
      async stream(req, consume) {
        await consume(Readable.from([zip1]), {
          status: 200,
          contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: zip1.byteLength,
        });
        return {
          kind: 'streamed',
          finalUrl: req.url,
          status: 200,
          contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          bytes: zip1.byteLength,
          aborted: false,
        };
      },
    };
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-30T12:00:00Z') });
    const read = await readKsBudgetFiles(ctx, {
      entries: [
        {
          county: 'Republic',
          entityName: 'Sample Cemetery',
          fileName: '5 Sample Cemetery 2025.xlsx',
          fileKind: 'cemetery',
          filenameYear: 2025,
          url: 'https://admin.ks.gov/browse/files/a1/download',
        },
        {
          county: 'Republic',
          entityName: 'Sample Cemetery',
          fileName: '5 Sample Cemetery 2027.xlsx',
          fileKind: 'cemetery',
          filenameYear: 2027,
          url: 'https://admin.ks.gov/browse/files/a2/download',
        },
      ],
      sleep: (ms) => {
        delays.push(ms);
        return Promise.resolve();
      },
      readEmbeddedImage: () =>
        Promise.resolve(
          'K.S.A. 17-1330\nCertificate\nPresident: Avery Vance\nBoard Member: Jordan Mercer',
        ),
    });
    expect(delays).toEqual([5_000]);
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.rows.map((r) => r.holder?.full).sort()).toEqual(['Avery Vance', 'Jordan Mercer']);
    }
  });

  it('follows two folder levels (year -> county), rotates 10 counties per night, and preserves previously saved county rows', async () => {
    expect(KS_COUNTIES.size).toBe(105);
    expect(KS_BUDGET_COUNTIES_PER_NIGHT).toBe(10);

    const allCounties = [...KS_COUNTIES.values()];
    const day1 = selectKsBudgetCountySlice(allCounties, '2026-12-30', 10);
    const day2 = selectKsBudgetCountySlice(allCounties, '2026-12-31', 10);
    expect(day1).toHaveLength(10);
    expect(day2).toHaveLength(10);
    expect(day1).not.toEqual(day2);
    // Covers all 105 counties across 11 consecutive nights.
    const covered = new Set<string>();
    for (let d = 0; d < 11; d += 1) {
      const iso = new Date(Date.UTC(2026, 11, 20 + d)).toISOString().slice(0, 10);
      for (const c of selectKsBudgetCountySlice(allCounties, iso, 10)) covered.add(c);
    }
    expect(covered.size).toBe(105);

    const startHtml = `
      <a href="/about">About</a>
      <a href="/municipal-budgets/2027">2027 Municipal Budgets</a>
      <a href="/municipal-budgets/2026">2026</a>
    `;
    expect(parseKsBudgetYearFoldersHtml(startHtml, KS_BUDGETS_INDEX_URL)).toEqual([
      { year: 2027, url: 'https://admin.ks.gov/municipal-budgets/2027' },
      { year: 2026, url: 'https://admin.ks.gov/municipal-budgets/2026' },
    ]);

    const year2027Html = `
      <a href="/offices/accounts-reports">Back</a>
      <a href="/municipal-budgets/2027/allen">Allen County</a>
      <a href="/municipal-budgets/2027/barton">05 - Barton</a>
      <a href="/municipal-budgets/2027/morris">Morris</a>
    `;
    expect(
      parseKsBudgetCountyFoldersHtml(
        year2027Html,
        2027,
        'https://admin.ks.gov/municipal-budgets/2027',
      ),
    ).toEqual([
      { county: 'Allen', year: 2027, url: 'https://admin.ks.gov/municipal-budgets/2027/allen' },
      { county: 'Barton', year: 2027, url: 'https://admin.ks.gov/municipal-budgets/2027/barton' },
      { county: 'Morris', year: 2027, url: 'https://admin.ks.gov/municipal-budgets/2027/morris' },
    ]);

    // End-to-end two-level folder crawl across two nights with countiesPerNight=1:
    // Night 1 reads one county and saves it; Night 2 reads a second county and preserves Night 1's rows.
    const zip = buildMinimalZip([
      { name: 'xl/media/page1.png', data: Buffer.from([0x89, 0x50, 0x4e, 0x47]) },
    ]);
    const pages: Record<string, Buffer> = {
      [KS_BUDGETS_INDEX_URL]: Buffer.from(
        `<a href="/municipal-budgets/2027">2027</a><a href="/municipal-budgets/2025">2025</a>`,
        'utf8',
      ),
      'https://admin.ks.gov/municipal-budgets/2027': Buffer.from(
        `<a href="/municipal-budgets/2027/allen">Allen</a><a href="/municipal-budgets/2027/barton">Barton</a>`,
        'utf8',
      ),
      'https://admin.ks.gov/municipal-budgets/2025': Buffer.from(
        `<a href="/municipal-budgets/2025/allen">Allen</a><a href="/municipal-budgets/2025/barton">Barton</a>`,
        'utf8',
      ),
      'https://admin.ks.gov/municipal-budgets/2027/allen': Buffer.from(
        `<a href="/browse/files/allen27/download">5 Prairie Cemetery District 2027</a>`,
        'utf8',
      ),
      'https://admin.ks.gov/municipal-budgets/2025/allen': Buffer.from(
        `<a href="/browse/files/allen25/download">5 Prairie Cemetery District 2025</a>`,
        'utf8',
      ),
      'https://admin.ks.gov/municipal-budgets/2027/barton': Buffer.from(
        `<a href="/browse/files/barton27/download">5 Cedar Cemetery District 2027</a>`,
        'utf8',
      ),
      'https://admin.ks.gov/municipal-budgets/2025/barton': Buffer.from(
        `<a href="/browse/files/barton25/download">5 Cedar Cemetery District 2025</a>`,
        'utf8',
      ),
      'https://admin.ks.gov/browse/files/allen27/download': zip,
      'https://admin.ks.gov/browse/files/allen25/download': zip,
      'https://admin.ks.gov/browse/files/barton27/download': zip,
      'https://admin.ks.gov/browse/files/barton25/download': zip,
    };

    const bucket = createMemoryBucket();
    const base = fakeFetcher(bucket, {});
    const requestedUrls: string[] = [];
    const fetcher: Fetcher = {
      ...base,
      async stream(req, consume) {
        requestedUrls.push(req.url);
        const body = pages[req.url];
        if (body === undefined) {
          return { kind: 'error', reason: 'http_status', status: 404 };
        }
        await consume(Readable.from([body]), {
          status: 200,
          contentType: req.url.endsWith('/download') ? 'application/octet-stream' : 'text/html',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: body.byteLength,
        });
        return {
          kind: 'streamed',
          finalUrl: req.url,
          status: 200,
          contentType: req.url.endsWith('/download') ? 'application/octet-stream' : 'text/html',
          bytes: body.byteLength,
          aborted: false,
        };
      },
    };

    const firstCounty = selectKsBudgetCountySlice(['Allen', 'Barton'], '2026-12-30', 1)[0];
    const secondCounty = selectKsBudgetCountySlice(['Allen', 'Barton'], '2026-12-31', 1)[0];
    expect(firstCounty).not.toBe(secondCounty);

    const ctxDay1 = fixtureContext({ bucket, fetcher, now: new Date('2026-12-30T12:00:00Z') });
    const run1 = await readKsBudgetFiles(ctxDay1, {
      countiesPerNight: 1,
      crawlDelayMs: 0,
      readEmbeddedImage: () =>
        Promise.resolve('K.S.A. 17-1330\nCertificate\nPresident: Avery Vance'),
    });
    expect(run1.kind).toBe('ok');
    if (run1.kind === 'ok') {
      expect(requestedUrls.length).toBeGreaterThan(1);
      expect(run1.rows).toHaveLength(1);
      expect(run1.rows[0]?.unit.county).toBe(firstCounty);
    }

    const ctxDay2 = fixtureContext({ bucket, fetcher, now: new Date('2026-12-31T12:00:00Z') });
    const run2 = await readKsBudgetFiles(ctxDay2, {
      countiesPerNight: 1,
      crawlDelayMs: 0,
      readEmbeddedImage: () =>
        Promise.resolve('K.S.A. 17-1330\nCertificate\nPresident: Jordan Mercer'),
    });
    expect(run2.kind).toBe('ok');
    if (run2.kind === 'ok') {
      expect(run2.rows.map((r) => r.unit.county).sort()).toEqual(['Allen', 'Barton']);
      expect(run2.rows.map((r) => r.holder?.full).sort()).toEqual(['Avery Vance', 'Jordan Mercer']);
    }
  });
});
