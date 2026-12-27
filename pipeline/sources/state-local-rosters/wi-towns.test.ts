import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { bodyOfficeOf } from '../../stages/local/bodies.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { wiTownBooks, parseWiTownBoards, readWiTownBoards } from './wi-towns.ts';
import type { PdfItem } from './va.ts';
const [jackson, oconto] = wiTownBooks;
const day = '2026-12-20',
  checkedAt = day + 'T16:00:00Z';
function c(x: number, y: number, str: string): PdfItem {
  return { x, y, str, width: 20 };
}
function town(i: number) {
  return 'TEST ' + String.fromCharCode(65 + i);
}
function jacksonPages() {
  const pages: PdfItem[][] = Array.from({ length: 48 }, () => []);
  pages[16] = [
    c(220, 416, 'TOWN OFFICIALS'),
    c(29, 340, town(0)),
    c(29, 320, 'Chairman'),
    c(173, 320, 'Casey Example'),
  ];
  pages[17] = [
    c(29, 740, town(0)),
    c(29, 720, 'Supervisor'),
    c(173, 720, 'Taylor Test'),
    c(29, 680, 'Supervisor'),
    c(173, 680, 'Avery Sample'),
    c(29, 640, 'Clerk/Treasurer'),
  ];
  for (let i = 1; i <= 20; i++) {
    const p = 17 + Math.ceil(i / 2);
    const y = i % 2 ? 740 : 340;
    pages[p]?.push(
      c(29, y, town(i)),
      c(29, y - 20, 'Chairperson'),
      c(173, y - 20, i === 20 ? 'Sample, Avery' : 'Avery Sample'),
      c(29, y - 60, 'Supervisor'),
      c(173, y - 60, 'Taylor Test'),
      c(29, y - 100, 'Supervisor'),
      c(173, y - 100, 'Chris Fixture'),
      c(29, y - 140, 'Clerk'),
      c(173, y - 140, 'Jordan Example'),
    );
  }
  return pages;
}
function ocontoPages() {
  const pages: PdfItem[][] = Array.from({ length: 85 }, () => []);
  for (let i = 0; i < 23; i++) {
    pages[47 + i] = [
      c(240, 741, 'TOWN OF ' + town(i)),
      c(39, 600, 'Chair'),
      c(112, 600, 'Avery Sample'),
      c(291, 600, 'unread'),
      c(39, 550, i >= 18 ? 'Supervisor 1' : 'Supervisor'),
      c(112, 550, 'Taylor Test'),
      c(39, 500, i >= 18 ? 'Supervisor 2' : 'Supervisor'),
      c(112, 500, i === 15 ? 'Vacant Position' : 'Chris Fixture'),
      c(39, 300, 'Treasurer'),
      c(112, 300, 'Jordan Example'),
    ];
    if (i === 16 || i === 17)
      pages[47 + i]?.push(
        c(39, 450, 'Supervisor'),
        c(112, 450, 'Blake Example'),
        c(39, 400, 'Supervisor'),
        c(112, 400, 'Parker Sample'),
      );
  }
  return pages;
}
describe('Wisconsin county town-board directories', () => {
  it('keeps complete unnumbered boards, including an exact continuation, without contact or term guesses', () => {
    for (const [book, pages, n] of [
      [jackson, jacksonPages(), 60],
      [oconto, ocontoPages(), 45],
    ] as const) {
      const result = parseWiTownBoards(pages, book, day);
      if (result.kind !== 'ok') throw Error('missing boards');
      expect(result.rows).toHaveLength(n);
      expect(new Set(result.rows.map((r) => r.unit.name)).size).toBe(n / 3);
      expect(
        result.rows.every(
          (r) =>
            r.termStart === null && r.termEnd === null && r.asOf === book.asOf && r.seat === null,
        ),
      ).toBe(true);
      expect(JSON.stringify(result.rows)).not.toMatch(
        /unread|Jordan Example|Vacant Position|Sample, Avery|Supervisor 1/,
      );
      expect(parseWiTownBoards(pages, book, '2027-04-01').kind).toBe('format');
      expect(parseWiTownBoards(pages.slice(1), book, day).kind).toBe('format');
    }
  });
  it('rejects town swaps across pages, duplicate names or towns and misplaced cells', () => {
    const mismatch = jacksonPages();
    mismatch[17]?.splice(0, 1, c(29, 740, town(1)));
    expect(parseWiTownBoards(mismatch, jackson, day).kind).toBe('format');
    for (const replace of [
      c(112, 600, 'Taylor Test'),
      c(103, 600, 'Avery Sample'),
      c(112, 600, 'Interim Supervisor'),
    ]) {
      const pages = ocontoPages();
      pages[47]?.splice(2, 1, replace);
      expect(parseWiTownBoards(pages, oconto, day).kind).toBe('format');
    }
    const repeated = ocontoPages();
    repeated[49]?.splice(0, 1, c(240, 741, 'TOWN OF ' + town(1)));
    expect(parseWiTownBoards(repeated, oconto, day).kind).toBe('format');
  });
  it('requires the same official county, active township, exact capacity, current proof and unique target at replay', () => {
    for (const [book, pages] of [
      [jackson, jacksonPages()],
      [oconto, ocontoPages()],
    ] as const) {
      const result = parseWiTownBoards(pages, book, day);
      if (result.kind !== 'ok') throw Error('missing boards');
      const rows = result.rows
        .filter((r) => r.unit.name === town(0))
        .map(directoryHolderOf)
        .filter((r) => r !== null);
      const unit = jurisdiction('census:990001', {
        state: 'WI',
        kind: 'township',
        name: 'Test A town',
        census_active: true,
      });
      const o = office('wi-board', {
        title: unit.name + ' Board Supervisor',
        jurisdiction_key: unit.source_key,
        office_type_id: 'township-board',
        district_key: 'tiger:cousub:' + book.fips + '00001',
        seats: 3,
      });
      const ref = officeRef(o.slug, {
        template_key: 'wi-muni-town-board',
        jurisdiction_key: unit.source_key,
        jurisdiction_kind: 'township',
        county_geoid: book.fips,
        office_type_id: o.office_type_id,
        district_key: o.district_key,
        seats: 3,
        body_size: 3,
      });
      const f = {
        rows,
        units: [unit],
        offices: [bodyOfficeOf(o)],
        records: new Map([[o.slug, o]]),
        refs: [ref],
        today: day,
        checkedAt,
      };
      expect(placeDirectoryRows(f).holdings).toHaveLength(3);
      const normUnit = { ...unit, name: 'Test-A town' };
      const normOffice = { ...o, title: normUnit.name + ' Board Supervisor' };
      expect(
        placeDirectoryRows({
          ...f,
          units: [normUnit],
          offices: [bodyOfficeOf(normOffice)],
          records: new Map([[normOffice.slug, normOffice]]),
        }).holdings,
      ).toHaveLength(3);
      for (const patch of [
        { refs: [ref, ref] },
        { refs: [{ ...ref, county_geoid: '55001' }] },
        { refs: [{ ...ref, body_size: 5 }] },
        { units: [{ ...unit, census_active: false }] },
        { rows: rows.slice(1) },
        { rows: rows.map((r) => ({ ...r, source_url: 'https://wrong.example/' })) },
        { rows: rows.map((r) => ({ ...r, quote: r.quote + ' changed' })) },
        { rows: rows.map((r) => ({ ...r, seat: 'Supervisor 1' })) },
        { rows: rows.map((r) => ({ ...r, term_end: '2027-04-01' })) },
      ])
        expect(placeDirectoryRows({ ...f, ...patch }).holdings).toHaveLength(0);
      expect(placeDirectoryRows({ ...f, today: '2026-12-28' }).holdings).toHaveLength(3);
    }
  });
  it('accepts both county books served one byte longer when form passes and rejects malformed bytes', async () => {
    const sources = await loadSources(),
      bucket = createMemoryBucket();
    const makeCtx = (payload: Buffer) => {
      const fetcher: Fetcher = {
        ...fakeFetcher(bucket, {}),
        async stream(req, consume) {
          expect(req.transientStream).toBe(true);
          expect(req.followRedirect?.('https://wrong.example/')).toBe(false);
          await consume(Readable.from([payload]), {
            status: 200,
            contentType: 'application/pdf',
            etag: null,
            lastModified: null,
            contentRange: null,
            contentLength: payload.length,
          });
          return {
            kind: 'streamed',
            bytes: payload.length,
            finalUrl: req.url,
            status: 200,
            aborted: false,
          };
        },
      };
      return fixtureContext({ bucket, fetcher, now: new Date(checkedAt) });
    };
    const badCtx = makeCtx(Buffer.from('%PDF-changed-fixture'));
    for (const [book, fixturePages, expectedRows] of [
      [jackson, jacksonPages, 60],
      [oconto, ocontoPages, 45],
    ] as const) {
      expect(sources.find((s) => s.id === book.key)).toMatchObject({
        url: book.url,
        state: 'WI',
        cadence: 'weekly',
      });
      expect((await readWiTownBoards(badCtx, book)).kind).toBe('format');
      expect((await readWiTownBoards(badCtx, { ...book })).kind).toBe('not_found');

      const base = await readWiTownBoards(makeCtx(Buffer.from('%PDF-wi-town')), book, () =>
        Promise.resolve(fixturePages()),
      );
      const longer = await readWiTownBoards(makeCtx(Buffer.from('%PDF-wi-town\n')), book, () =>
        Promise.resolve(fixturePages()),
      );
      expect(base.kind).toBe('ok');
      expect(longer.kind).toBe('ok');
      if (base.kind === 'ok' && longer.kind === 'ok') {
        expect(longer.rows).toHaveLength(expectedRows);
        expect(longer.rows).toEqual(base.rows);
      }
    }
  });
});
