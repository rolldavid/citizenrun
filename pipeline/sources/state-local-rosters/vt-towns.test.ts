import { Readable } from 'node:stream';
import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { directoryHolderOf } from '../../stages/s09-local.ts';
import { vtHoldings } from '../../stages/local/vt-towns.ts';
import type { RosterRead, StoredDirectories } from '../../stages/local/state.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { vtBooks, vtBoards, vtOfficers, vtMember, readVtTown } from './vt-towns.ts';
import type { PdfItem } from './va.ts';
const [board, clerk, treasurer] = vtBooks;
const day = '2026-12-20',
  checkedAt = day + 'T09:00:00Z';
const source = 'Vermont Secretary of State - Elections Division';
const persons = [
  'Avery Sample',
  'Parker Fixture',
  'Casey Example',
  'Morgan Demo',
  'Jordan Model',
  'Taylor Proof',
  'Quinn Check',
];
function sheets() {
  return [
    ["Vermont Town Clerks' Contact Information"],
    [source],
    [clerk.update],
    [],
    ['County', 'Town Name', 'Title', 'First Name', 'Last Name', 'Email'],
    ['Addison', 'Example', 'Town Clerk', 'River', 'Test', 'omit@example.org'],
    ...Array.from({ length: 246 }, (_, i) => [
      'Addison',
      'City ' + String(i),
      'City Clerk',
      'Taylor',
      'Sample',
    ]),
  ];
}
function pages(count = 3) {
  const c = (x: number, y: number, str: string) => ({ x, y, str, width: 20 });
  const data: PdfItem[][] = Array.from({ length: 12 }, (_, index) => {
    const y = index === 0 ? 552 : 587;
    return [
      c(44, y, 'Town/City'),
      c(107, y, 'Legislative Body'),
      c(238, y, 'Position'),
      c(322, y, 'First Name'),
      c(372, y, 'Last Name'),
    ];
  });
  data[0]?.unshift(
    c(44, 585, 'Vermont Selectboard Members'),
    c(44, 578, source),
    c(44, 572, board.update),
  );
  for (let i = 0; i < 792; i++) {
    const [first, last] = (persons[i % persons.length] ?? '').split(' ');
    const y = 516 - (i % 66) * 7;
    data[Math.floor(i / 66)]?.push(
      c(44, y, i < count ? 'Example' : 'Other'),
      c(107, y, 'Selectboard'),
      c(238, y, i === 0 ? 'Chair' : 'Member'),
      c(322, y, first ?? ''),
      c(372, y, last ?? ''),
      c(439, y, 'omit@example.org'),
    );
  }
  return data;
}
function fixture() {
  const unit = jurisdiction('census:990001', {
    name: 'Example town',
    kind: 'township',
    state: 'VT',
    census_active: true,
  });
  const offices = vtBooks.map((b) =>
    office('vt-' + b.template, {
      jurisdiction_key: unit.source_key,
      title: b.title + ', Example town',
      office_type_id: b === board ? 'township-board' : 'township-officer',
      district_key: 'tiger:cousub:5000199900',
      seats: b === board ? 3 : 1,
      body_size: b === board ? 3 : null,
    }),
  );
  const refs = offices.map((o, i) =>
    officeRef(o.slug, {
      jurisdiction_key: unit.source_key,
      jurisdiction_kind: 'township',
      office_type_id: o.office_type_id,
      district_key: o.district_key,
      county_geoid: '50001',
      template_key: 'town-' + (vtBooks[i]?.template ?? '') + '-floor-1',
      seats: o.seats,
      template_seats: o.seats,
      body_size: o.body_size,
      schedule: 'vt_muni_town_meeting',
      track_set: 'vt_muni_floor',
    }),
  );
  const rows = [
    ...persons.slice(0, 3).map((n) => vtMember(board, 'Example', null, n, day)),
    vtMember(clerk, 'Example', 'Addison', 'River Test', day),
    vtMember(treasurer, 'Example', 'Addison', 'Robin Test', day),
  ]
    .filter((r) => r !== null)
    .map(directoryHolderOf)
    .filter((r) => r !== null);
  const read: RosterRead<StoredDirectories> = {
    state: 'VT',
    source: 'directories',
    read_at: checkedAt,
    read_on: day,
    payload: { rows, outcomes: Object.fromEntries(vtBooks.map((b) => [b.key, 'ok'])) },
  };
  return {
    read,
    units: [unit],
    refs,
    records: new Map(offices.map((o) => [o.slug, o])),
    blocked: new Set<string>(),
    today: day,
  };
}
describe('Vermont town registers', () => {
  it('uses only the town officer named under the right sheet title and date', () => {
    const input = sheets(),
      found = vtOfficers(clerk, input, day);
    expect(found).toHaveLength(1);
    expect(found?.[0]?.quote).toBe(clerk.update + ' … Addison … Example … Town Clerk … River Test');
    expect(JSON.stringify(found)).not.toContain('@');
    expect(vtOfficers(treasurer, input, day)).toBeNull();
    expect(vtOfficers(clerk, input.slice(0, -1), day)).toBeNull();
    input[2] = ['Last Updated: January 1, 2026'];
    expect(vtOfficers(clerk, input, day)).toBeNull();
    expect(vtMember(clerk, 'Example', 'Addison', 'Interim Officer', day)).toBeNull();
  });
  it('checks the published body and columns and withholds boards that do not fit', () => {
    const found = vtBoards(pages(), day);
    expect(found?.map((r) => r.holder?.full)).toEqual(persons.slice(0, 3));
    expect(JSON.stringify(found)).not.toContain('@');
    expect(vtBoards(pages(5), day)?.map((r) => r.holder?.full)).toEqual(persons.slice(0, 5));
    expect(vtBoards(pages(7), day)?.map((r) => r.holder?.full)).toEqual(persons.slice(0, 7));
    for (const n of [2, 4, 6, 8]) expect(vtBoards(pages(n), day)).toEqual([]);
    expect(vtBoards(pages().slice(0, 11), day)).toBeNull();
    const altered = pages();
    altered[0]?.splice(10, 1, { x: 238, y: 516, width: 20, str: 'District 1' });
    expect(vtBoards(altered, day)).toEqual([]);
    const inclusive = pages();
    inclusive[0]?.splice(10, 1, { x: 238, y: 516, width: 20, str: 'Chairwoman' });
    inclusive[0]?.splice(16, 1, { x: 238, y: 509, width: 20, str: 'Vice Chairperson' });
    inclusive[0]?.splice(22, 1, { x: 238, y: 502, width: 20, str: 'Selectwoman' });
    inclusive[0]?.splice(12, 1, { x: 372, y: 516, width: 20, str: 'Sample, Jr.' });
    expect(vtBoards(inclusive, day)?.map((r) => [r.holder?.full, r.holder?.suffix])).toEqual([
      ['Avery Sample, Jr.', 'jr'],
      ['Parker Fixture', null],
      ['Casey Example', null],
    ]);
    expect(vtMember(clerk, 'Example', 'Addison', 'River Test, III', day)?.holder).toMatchObject({
      full: 'River Test, III',
      suffix: 'iii',
    });
    for (const bad of ['Test, River', 'River Test, Esq.'])
      expect(vtMember(clerk, 'Example', 'Addison', bad, day)).toBeNull();
  });
  it('keeps the register date, requires exact town, county, membership and capacity, and gives occupied offices precedence', () => {
    const f = fixture();
    const found = vtHoldings(f);
    expect(found).toHaveLength(5);
    expect(found[0]).toMatchObject({
      since: null,
      termEnd: null,
      officeKey: 'vt-selectboard',
      proof: {
        checked_at: checkedAt,
        quote: board.update + ' … Example … Selectboard … Avery Sample',
      },
    });
    expect(vtHoldings({ ...f, blocked: new Set(['vt-selectboard']) })).toHaveLength(2);
    expect(vtHoldings({ ...f, refs: [...f.refs, ...f.refs] })).toEqual([]);
    expect(
      vtHoldings({ ...f, refs: f.refs.map((r) => ({ ...r, county_geoid: '50003' })) }),
    ).toEqual([]);
    for (const today of ['2026-12-19', '2027-02-27'])
      expect(vtHoldings({ ...f, today })).toEqual([]);
    expect(vtHoldings({ ...f, today: '2026-12-28' })).toHaveLength(5);
    const { read } = f;
    const { rows } = read.payload;
    for (const change of [
      { seat: '1' },
      { as_of: '2026-01-01' },
      { term_end: '2027-03-01' },
      { quote: 'changed' },
      { read_on: '2026-12-17' },
      { source_url: 'https://other.test/' },
    ])
      expect(
        vtHoldings({
          ...f,
          read: {
            ...read,
            payload: { ...read.payload, rows: rows.map((r) => ({ ...r, ...change })) },
          },
        }),
      ).toEqual([]);
    const partial = rows.slice(1);
    expect(
      vtHoldings({ ...f, read: { ...read, payload: { ...read.payload, rows: partial } } }),
    ).toHaveLength(2);
    const refused = { ...read.payload.outcomes, [clerk.key]: 'refused' };
    expect(
      vtHoldings({ ...f, read: { ...read, payload: { ...read.payload, outcomes: refused } } }),
    ).toHaveLength(3);
    const saintUnit = jurisdiction('census:990002', {
      name: 'Saint Albans town',
      kind: 'township',
      state: 'VT',
      census_active: true,
    });
    const saintOffices = vtBooks.map((b) =>
      office('vt-st-' + b.template, {
        jurisdiction_key: saintUnit.source_key,
        title: b.title + ', Saint Albans town',
        office_type_id: b === board ? 'township-board' : 'township-officer',
        district_key: 'tiger:cousub:5000199902',
        seats: b === board ? 3 : 1,
        body_size: b === board ? 3 : null,
      }),
    );
    const saintRefs = saintOffices.map((o, i) =>
      officeRef(o.slug, {
        jurisdiction_key: saintUnit.source_key,
        jurisdiction_kind: 'township',
        office_type_id: o.office_type_id,
        district_key: o.district_key,
        county_geoid: '50001',
        template_key: 'town-' + (vtBooks[i]?.template ?? '') + '-floor-1',
        seats: o.seats,
        template_seats: o.seats,
        body_size: o.body_size,
        schedule: 'vt_muni_town_meeting',
        track_set: 'vt_muni_floor',
      }),
    );
    const saintRows = [
      ...persons.slice(0, 3).map((n) => vtMember(board, 'St. Albans', null, n, day)),
      vtMember(clerk, 'St. Albans', 'Addison', 'River Test', day),
      vtMember(treasurer, 'Saint Albans', 'Addison', 'Robin Test', day),
    ]
      .filter((r) => r !== null)
      .map(directoryHolderOf)
      .filter((r) => r !== null);
    const saintInput = {
      ...f,
      units: [saintUnit],
      refs: saintRefs,
      records: new Map(saintOffices.map((o) => [o.slug, o])),
      read: { ...read, payload: { ...read.payload, rows: saintRows } },
    };
    expect(vtHoldings(saintInput)).toHaveLength(5);
    expect(
      vtHoldings({
        ...saintInput,
        units: [saintUnit, { ...saintUnit, source_key: 'census:990003', name: 'St. Albans town' }],
      }),
    ).toEqual([]);
  });
  it('accepts all three Vermont books with changed bytes when form passes and rejects malformed bytes', async () => {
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
    for (const book of vtBooks) {
      expect(sources.find((s) => s.id === book.key)).toMatchObject({
        url: book.url,
        state: 'VT',
        cadence: 'weekly',
      });
      expect((await readVtTown(badCtx, book)).kind).toBe('format');
      expect((await readVtTown(badCtx, { ...book })).kind).toBe('not_found');
    }

    // Selectboard PDF served 1 byte longer passes with identical rows.
    const sbBase = await readVtTown(makeCtx(Buffer.from('%PDF-vt-sb')), board, () =>
      Promise.resolve(pages()),
    );
    const sbLonger = await readVtTown(makeCtx(Buffer.from('%PDF-vt-sb\n')), board, () =>
      Promise.resolve(pages()),
    );
    expect(sbBase.kind).toBe('ok');
    expect(sbLonger.kind).toBe('ok');
    if (sbBase.kind === 'ok' && sbLonger.kind === 'ok') {
      expect(sbLonger.rows).toHaveLength(3);
      expect(sbLonger.rows).toEqual(sbBase.rows);
    }

    // Clerks and Treasurers XLSX workbooks with different bytes (extra contact cell byte) pass.
    const buildXlsx = async (
      book: (typeof vtBooks)[1] | (typeof vtBooks)[2],
      extraByte: string,
    ) => {
      const wb = new ExcelJS.Workbook();
      const ws = wb.addWorksheet('Sheet1');
      const dataRows = sheets().map((row, idx) => {
        if (idx === 0)
          return [
            `Vermont Town ${book.role === 'Town Clerk' ? 'Clerks' : 'Treasurers'}' Contact Information`,
          ];
        if (idx === 5)
          return ['Addison', 'Example', book.role, 'River', 'Test', 'omit@example.org' + extraByte];
        return row;
      });
      for (const row of dataRows) ws.addRow(row);
      return Buffer.from(await wb.xlsx.writeBuffer());
    };
    for (const book of [clerk, treasurer] as const) {
      const baseBuf = await buildXlsx(book, '');
      const longerBuf = await buildXlsx(book, 'x');
      const r1 = await readVtTown(makeCtx(baseBuf), book);
      const r2 = await readVtTown(makeCtx(longerBuf), book);
      expect(r1.kind).toBe('ok');
      expect(r2.kind).toBe('ok');
      if (r1.kind === 'ok' && r2.kind === 'ok') {
        expect(r2.rows).toHaveLength(1);
        expect(r2.rows).toEqual(r1.rows);
      }
    }
  });
  it('places five- and seven-member selectboards only on matching verified board sizes and strips Town suffix', () => {
    const f = fixture();
    const fiveRows = persons
      .slice(0, 5)
      .map((n) => vtMember(board, 'Example', null, n, day))
      .filter((r) => r !== null)
      .map(directoryHolderOf)
      .filter((r) => r !== null);
    // Refused when the modeled selectboard still holds 3 seats.
    expect(
      vtHoldings({
        ...f,
        read: { ...f.read, payload: { ...f.read.payload, rows: fiveRows } },
      }),
    ).toEqual([]);
    // Placed when the verified board size is 5.
    const boardRecord = f.records.get('vt-selectboard');
    if (!boardRecord) throw new Error('missing board record');
    const sized5Records = new Map(f.records);
    sized5Records.set('vt-selectboard', { ...boardRecord, seats: 5, body_size: 5 });
    const sized5Refs = f.refs.map((r) =>
      r.slug === 'vt-selectboard' ? { ...r, seats: 5, template_seats: 5, body_size: 5 } : r,
    );
    const placed5 = vtHoldings({
      ...f,
      records: sized5Records,
      refs: sized5Refs,
      read: { ...f.read, payload: { ...f.read.payload, rows: fiveRows } },
    });
    expect(placed5).toHaveLength(5);
    expect(placed5.every((h) => h.since === null && h.termEnd === null)).toBe(true);
    // Seven-member board on verified 7-seat model, including town name ending in "Town" (e.g. Barre Town).
    const barreUnit = jurisdiction('census:990010', {
      name: 'Barre town',
      kind: 'township',
      state: 'VT',
      census_active: true,
    });
    const barreOffice = office('vt-barre-selectboard', {
      jurisdiction_key: barreUnit.source_key,
      title: board.title + ', Barre town',
      office_type_id: 'township-board',
      district_key: 'tiger:cousub:5002303250',
      seats: 7,
      body_size: 7,
    });
    const barreRef = officeRef(barreOffice.slug, {
      jurisdiction_key: barreUnit.source_key,
      jurisdiction_kind: 'township',
      office_type_id: 'township-board',
      district_key: barreOffice.district_key,
      county_geoid: '50023',
      template_key: 'town-selectboard-australian-1',
      seats: 7,
      template_seats: 7,
      body_size: 7,
      schedule: 'vt_muni_town_meeting',
      track_set: 'vt_muni_australian',
    });
    const sevenRows = persons
      .slice(0, 7)
      .map((n) => vtMember(board, 'Barre Town', null, n, day))
      .filter((r) => r !== null)
      .map(directoryHolderOf)
      .filter((r) => r !== null);
    expect(
      vtHoldings({
        ...f,
        units: [barreUnit],
        refs: [barreRef],
        records: new Map([[barreOffice.slug, barreOffice]]),
        read: { ...f.read, payload: { ...f.read.payload, rows: sevenRows } },
      }),
    ).toHaveLength(7);
  });
});
