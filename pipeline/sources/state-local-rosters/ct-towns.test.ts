import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { directoryHolderOf } from '../../stages/s09-local.ts';
import { ctHoldings } from '../../stages/local/ct-towns.ts';
import type { RosterRead, StoredDirectories } from '../../stages/local/state.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { ctBooks, ctPages, ctOfficer, readCtTown, type CtBook } from './ct-towns.ts';
import type { PdfItem } from './va.ts';
const [clerk, registrar] = ctBooks;
const day = '2026-12-20',
  checkedAt = day + 'T09:00:00Z';
function pages(book: CtBook, tag = 'Re-e') {
  const cell = (x: number, y: number, str: string) => ({ x, y, str, width: 20 });
  const all: PdfItem[][] = Array.from({ length: book.pages }, () => []);
  all[0] = [
    cell(20, 713, 'State of Connecticut'),
    cell(20, 569, book.header),
    cell(20, 54, book.stamp),
  ];
  for (let i = 0; i < 169; i++) {
    const town = 'Sample ' + String.fromCharCode(65 + Math.floor(i / 13), 65 + (i % 13));
    const body = all[1 + (i % (book.pages - 1))];
    body?.push(
      cell(32, 501, 'Avery Example'),
      cell(32, 491, town + ' (D) ' + book.title + ' ' + tag),
      cell(32, 481, 'omit@example.org'),
    );
    if (book === registrar)
      body?.push(
        cell(331, 501, 'Parker Fixture'),
        cell(331, 490, town + ' (R) Registrar Of Voters Appo'),
      );
  }
  return all;
}
function fixture(town = 'Example') {
  const unit = jurisdiction('census:990001', {
    name: town + ' town',
    state: 'CT',
    kind: 'township',
    census_active: true,
  });
  const offices = ctBooks.map((b) =>
    office(b.key, {
      jurisdiction_key: unit.source_key,
      title: (b === clerk ? 'Town clerk' : 'Registrar of voters') + ', ' + unit.name,
      office_type_id: 'township-officer',
      district_key: 'tiger:cousub:0911099900',
      seats: b.size,
      body_size: null,
    }),
  );
  const refs = offices.map((o) =>
    officeRef(o.slug, {
      jurisdiction_key: unit.source_key,
      jurisdiction_kind: 'township',
      office_type_id: o.office_type_id,
      district_key: o.district_key,
      county_geoid: '09110',
      template_key:
        o.seats === 2 ? 'town-registrars' : town === 'Union' ? 'union-clerk' : 'town-clerk',
      seats: o.seats,
      template_seats: o.seats,
      body_size: null,
      schedule:
        o.seats === 2 ? 'ct_muni_registrar' : town === 'Union' ? 'ct_muni_may' : 'ct_muni_november',
      track_set: o.seats === 2 ? 'ct_muni_registrar' : 'ct_muni_partisan',
    }),
  );
  const rows = [
    ctOfficer(clerk, town, 'River Test', 'Re-e', day),
    ctOfficer(registrar, town, 'Avery Example', 'Elec', day),
    ctOfficer(registrar, town, 'Parker Fixture', 'Appo', day),
  ]
    .filter((r) => r !== null)
    .map(directoryHolderOf)
    .filter((r) => r !== null);
  const read: RosterRead<StoredDirectories> = {
    state: 'CT',
    source: 'directories',
    read_at: checkedAt,
    read_on: day,
    payload: { rows, outcomes: Object.fromEntries(ctBooks.map((b) => [b.key, 'ok'])) },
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
describe('Connecticut municipal registers', () => {
  it('reads only the dated register and the named role immediately below the name in the same column', () => {
    for (const book of ctBooks) {
      const cells = pages(book);
      const rows = ctPages(book, cells, day);
      expect(rows).toHaveLength(169 * book.size);
      expect(JSON.stringify(rows)).not.toMatch(/@/);
      expect(rows?.[0]?.party).toBe('D');
      expect(rows?.[0]?.quote).toBe(
        book.header +
          ' … ' +
          book.stamp +
          ' … Avery Example … Sample AA (D) … ' +
          book.title +
          ' Re-e',
      );
      expect(ctPages(book, pages(book, 'Unkn'), day)).toEqual([]);
      expect(ctPages(book, pages(book, 'Appo'), day)).toEqual([]);
      expect(ctPages(book, cells.slice(1), day)).toBeNull();
      cells[0]?.pop();
      expect(ctPages(book, cells, day)).toBeNull();
    }
    for (const change of [
      { x: 331 },
      { y: 489 },
      { str: 'Sample AA (R) Deputy Registrar Of Voters Elec' },
    ]) {
      const input = pages(registrar);
      const role = input[1]?.[1];
      if (role) Object.assign(role, change);
      expect(ctPages(registrar, input, day)).toBeNull();
    }
    const identical = pages(registrar);
    const second = identical[1]?.[3];
    if (second) Object.assign(second, { str: 'Avery Example' });
    expect(ctPages(registrar, identical, day)).toHaveLength(336);
    for (const name of [
      'Vacant Seat',
      'Acting Clerk',
      'Open Position',
      'Deputy Registrar',
      'Example, Avery',
      'Avery Example, Esq.',
    ])
      expect(ctOfficer(clerk, 'Sample', name, 'Elec', day)).toBeNull();
    expect(ctOfficer(clerk, 'Sample', 'Avery Example, Jr.', 'Elec', day)?.holder).toMatchObject({
      full: 'Avery Example, Jr.',
      suffix: 'jr',
    });
    const suffixed = pages(registrar);
    const first = suffixed[1]?.[0];
    if (first) Object.assign(first, { str: 'Avery Example, III' });
    expect(ctPages(registrar, suffixed, day)).toHaveLength(338);
  });
  it('matches only exact active town offices, both clerk cycles, and intact registrar pairs', () => {
    for (const town of ['Example', 'Union']) {
      const f = fixture(town);
      const found = ctHoldings(f);
      expect(found).toHaveLength(3);
      expect(found[2]).toMatchObject({
        officeKey: registrar.key,
        seatLabel: null,
        since: null,
        termEnd: null,
        proof: {
          source_url: registrar.url,
          checked_at: checkedAt,
          quote: expect.stringContaining('Registrar Of Voters Appo'),
        },
      });
      expect(ctHoldings({ ...f, blocked: new Set([clerk.key]) })).toHaveLength(2);
      expect(ctHoldings({ ...f, units: [...f.units, ...f.units] })).toEqual([]);
      expect(ctHoldings({ ...f, refs: [...f.refs, ...f.refs] })).toEqual([]);
      for (const change of [
        { county_geoid: '09120' },
        { template_seats: 3 },
        { schedule: 'other' },
        { body_size: 1 },
      ]) {
        expect(ctHoldings({ ...f, refs: f.refs.map((r) => ({ ...r, ...change })) })).toEqual([]);
      }
      for (const change of [{ placeholder: true }, { title: 'Town clerk' }, { seats: 4 }]) {
        expect(
          ctHoldings({
            ...f,
            records: new Map([...f.records].map(([k, v]) => [k, { ...v, ...change }])),
          }),
        ).toEqual([]);
      }
      const { read } = f;
      const { rows } = read.payload;
      for (const partial of [
        rows.slice(0, 2),
        [...rows, ...rows.slice(2)],
        rows.map((r) => ({ ...r, quote: r.quote.replace(' Elec', ' Appo') })),
      ]) {
        expect(
          ctHoldings({ ...f, read: { ...read, payload: { ...read.payload, rows: partial } } }),
        ).toHaveLength(1);
      }
    }
    const f = fixture('North Haven');
    const baseUnit = f.units[0];
    if (!baseUnit) throw new Error('Missing fixture unit');
    const casedUnit = { ...baseUnit, name: 'North-Haven town' };
    const casedRecords = new Map(
      [...f.records].map(([k, v]) => [
        k,
        { ...v, title: v.title.replace('North Haven', 'North-Haven') },
      ]),
    );
    expect(ctHoldings({ ...f, units: [casedUnit], records: casedRecords })).toHaveLength(3);
    expect(
      ctHoldings({
        ...f,
        units: [casedUnit, { ...baseUnit, source_key: 'census:990002' }],
        records: casedRecords,
      }),
    ).toEqual([]);
  });
  it('rejects altered proofs, retained rows without checks, stale reads, and holds registrars past January 6', () => {
    const f = fixture(),
      { read } = f;
    for (const today of ['2026-12-19', '2028-03-03'])
      expect(ctHoldings({ ...f, today })).toEqual([]);
    expect(ctHoldings({ ...f, today: '2026-12-28' })).toHaveLength(3);
    // Regular November-election town clerks stay current through 2028-01-02 (term starts Jan 3, 2028),
    // enter the 60-day hold on 2028-01-03 through 2028-03-02, and expire on 2028-03-03.
    const jan2_2028 = ctHoldings({ ...f, today: '2028-01-02' });
    expect(jan2_2028.map((h) => [h.officeKey, h.termEndedOn ?? null])).toEqual([[clerk.key, null]]);
    const jan3_2028 = ctHoldings({ ...f, today: '2028-01-03' });
    expect(jan3_2028.map((h) => [h.officeKey, h.termEndedOn ?? null])).toEqual([
      [clerk.key, '2028-01-02'],
    ]);
    const mar2_2028 = ctHoldings({ ...f, today: '2028-03-02' });
    expect(mar2_2028.map((h) => [h.officeKey, h.termEndedOn ?? null])).toEqual([
      [clerk.key, '2028-01-02'],
    ]);
    // Union town clerk (May election) stays current through 2027-06-30 (term starts Jul 1, 2027),
    // enters the 60-day hold on 2027-07-01 through 2027-08-29, and expires on 2027-08-30.
    const unionFixture = fixture('Union');
    expect(
      ctHoldings({ ...unionFixture, today: '2027-06-30' }).map((h) => [
        h.officeKey,
        h.termEndedOn ?? null,
      ]),
    ).toEqual([[clerk.key, null]]);
    expect(
      ctHoldings({ ...unionFixture, today: '2027-07-01' }).map((h) => [
        h.officeKey,
        h.termEndedOn ?? null,
      ]),
    ).toEqual([[clerk.key, '2027-06-30']]);
    expect(
      ctHoldings({ ...unionFixture, today: '2027-08-29' }).map((h) => [
        h.officeKey,
        h.termEndedOn ?? null,
      ]),
    ).toEqual([[clerk.key, '2027-06-30']]);
    expect(ctHoldings({ ...unionFixture, today: '2027-08-30' })).toEqual([]);
    // January 6 registrar turnover holds both registrars for 60 days with termEndedOn while town clerk stays current.
    const jan6 = ctHoldings({ ...f, today: '2027-01-06' });
    expect(jan6).toHaveLength(3);
    expect(jan6.find((h) => h.officeKey === clerk.key)?.termEndedOn).toBeUndefined();
    expect(
      jan6
        .filter((h) => h.officeKey === registrar.key)
        .every((h) => h.termEndedOn === '2027-01-05'),
    ).toBe(true);
    // Carried registrar rows after readCtTown returns not_found on Jan 6 also stay held through March 6.
    const carriedJan6 = ctHoldings({
      ...f,
      today: '2027-03-06',
      read: {
        ...read,
        read_at: '2027-03-06T09:00:00Z',
        payload: {
          ...read.payload,
          outcomes: { [clerk.key]: 'ok', [registrar.key]: 'not_found' },
          attempted_at: { [clerk.key]: checkedAt, [registrar.key]: '2027-03-06T09:00:00Z' },
          retained_checks: { [registrar.key]: checkedAt },
        },
      },
    });
    expect(carriedJan6).toHaveLength(3);
    expect(
      carriedJan6
        .filter((h) => h.officeKey === registrar.key)
        .every((h) => h.carried === true && h.termEndedOn === '2027-01-05'),
    ).toBe(true);
    // Day 61 past 2027-01-05 (2027-03-07) expires pre-turnover registrars while keeping the in-term town clerk.
    expect(ctHoldings({ ...f, today: '2027-03-07' }).map((h) => h.officeKey)).toEqual([clerk.key]);
    // ctOfficer stays open past January 6 so new editions can be read; placement enforces holds/expiry.
    expect(ctOfficer(clerk, 'Sample', 'Avery Example', 'Elec', '2027-01-05')).not.toBeNull();
    expect(ctOfficer(clerk, 'Sample', 'Avery Example', 'Elec', '2027-01-01')).not.toBeNull();
    expect(ctOfficer(clerk, 'Sample', 'Avery Example', 'Elec', '2027-01-06')).not.toBeNull();
    expect(ctOfficer(clerk, 'Union', 'Avery Example', 'Elec', '2027-07-01')).not.toBeNull();
    expect(ctOfficer(clerk, 'Sample', 'Avery Example', 'Elec', '2028-01-03')).not.toBeNull();
    expect(ctOfficer(registrar, 'Sample', 'Avery Example', 'Elec', '2027-01-05')).not.toBeNull();
    expect(ctOfficer(registrar, 'Sample', 'Avery Example', 'Elec', '2027-01-06')).not.toBeNull();
    expect(ctOfficer(registrar, 'Sample', 'Avery Example', 'Elec', '2026-12-19')).toBeNull();
    for (const change of [
      { quote: 'edited' },
      { as_of: '2026-12-20' },
      { term_end: '2027-01-06' },
      { read_on: '2026-12-19' },
      { source_url: 'https://other.example/' },
      { seat: '2' },
      { office_title: 'Deputy' },
      { unit_name: 'Other' },
    ]) {
      const rows = read.payload.rows.map((r) => ({ ...r, ...change }));
      expect(ctHoldings({ ...f, read: { ...read, payload: { ...read.payload, rows } } })).toEqual(
        [],
      );
    }
    expect(
      ctHoldings({
        ...f,
        read: {
          ...read,
          payload: { ...read.payload, retained_checks: { [registrar.key]: checkedAt } },
        },
      }),
    ).toHaveLength(1);
    expect(
      ctHoldings({
        ...f,
        read: {
          ...read,
          payload: { ...read.payload, outcomes: { [clerk.key]: 'refused', [registrar.key]: 'ok' } },
        },
      }),
    ).toHaveLength(2);
  });
  it('accepts both books served one byte longer when form passes and rejects malformed bytes', async () => {
    const sources = await loadSources(),
      bucket = createMemoryBucket();
    const makeCtx = (payload: Buffer, date = day) => {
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
      return fixtureContext({ bucket, fetcher, now: new Date(`${date}T09:00:00Z`) });
    };
    const badCtx = makeCtx(Buffer.from('%PDF-changed-fixture'));
    for (const book of ctBooks) {
      expect(sources.find((s) => s.id === book.key)).toMatchObject({
        url: book.url,
        state: 'CT',
        cadence: 'weekly',
      });
      expect((await readCtTown(badCtx, book)).kind).toBe('format');
      expect((await readCtTown(badCtx, { ...book })).kind).toBe('not_found');

      const base = await readCtTown(makeCtx(Buffer.from('%PDF-ct'), '2027-01-07'), book, () =>
        Promise.resolve(pages(book)),
      );
      const longer = await readCtTown(makeCtx(Buffer.from('%PDF-ct\n'), '2027-01-07'), book, () =>
        Promise.resolve(pages(book)),
      );
      expect(base.kind).toBe('ok');
      expect(longer.kind).toBe('ok');
      if (base.kind === 'ok' && longer.kind === 'ok') {
        expect(longer.rows).toHaveLength(169 * book.size);
        expect(longer.rows).toEqual(base.rows);
      }
    }
  });
  it('holds stale 2026 registrar reads on Jan 6 while accepting a new 2027-dated registrar edition as current', () => {
    const f = fixture('Example');
    // Re-reading the unchanged September 2026 PDF on 2027-01-06 keeps clerks current and holds registrars.
    const jan6At = '2027-01-06T09:00:00Z';
    const staleJan6Rows = [
      ctOfficer(clerk, 'Example', 'River Test', 'Re-e', '2027-01-06'),
      ctOfficer(registrar, 'Example', 'Avery Example', 'Elec', '2027-01-06'),
      ctOfficer(registrar, 'Example', 'Parker Fixture', 'Appo', '2027-01-06'),
    ]
      .filter((r) => r !== null)
      .map(directoryHolderOf)
      .filter((r) => r !== null);
    const heldJan6 = ctHoldings({
      ...f,
      today: '2027-01-06',
      read: {
        ...f.read,
        read_at: jan6At,
        read_on: '2027-01-06',
        payload: { ...f.read.payload, rows: staleJan6Rows },
      },
    });
    expect(heldJan6).toHaveLength(3);
    expect(heldJan6.find((h) => h.officeKey === clerk.key)?.termEndedOn).toBeUndefined();
    expect(
      heldJan6
        .filter((h) => h.officeKey === registrar.key)
        .every((h) => h.termEndedOn === '2027-01-05'),
    ).toBe(true);
    // Past day 60 (2027-03-07), the unedited 2026 registrar edition expires while the town clerk stays.
    expect(
      ctHoldings({
        ...f,
        today: '2027-03-07',
        read: {
          ...f.read,
          read_at: jan6At,
          read_on: '2027-01-06',
          payload: { ...f.read.payload, rows: staleJan6Rows },
        },
      }).map((h) => h.officeKey),
    ).toEqual([clerk.key]);

    // A newly stamped January 7, 2027 registrar edition is accepted as current immediately and past March 7.
    const jan7Edition = {
      stamp: 'Thursday, January 7, 2027 at 9:15:00 AM',
      asOf: '2027-01-07',
    };
    const updatedPages = pages(registrar).map((page) => [...page]);
    if (updatedPages[0]?.[2]) {
      updatedPages[0][2] = { ...updatedPages[0][2], str: jan7Edition.stamp };
    }
    expect(ctPages(registrar, updatedPages, '2027-01-07')).toHaveLength(169 * 2);
    const freshJan7Rows = [
      ctOfficer(clerk, 'Example', 'River Test', 'Re-e', '2027-01-07'),
      ctOfficer(registrar, 'Example', 'Avery Example', 'Elec', '2027-01-07', null, jan7Edition),
      ctOfficer(registrar, 'Example', 'Parker Fixture', 'Appo', '2027-01-07', null, jan7Edition),
    ]
      .filter((r) => r !== null)
      .map(directoryHolderOf)
      .filter((r) => r !== null);
    for (const checkDay of ['2027-01-07', '2027-03-10'] as const) {
      const seated = ctHoldings({
        ...f,
        today: checkDay,
        read: {
          ...f.read,
          read_at: '2027-01-07T09:00:00Z',
          read_on: '2027-01-07',
          payload: { ...f.read.payload, rows: freshJan7Rows },
        },
      });
      expect(seated, checkDay).toHaveLength(3);
      expect(
        seated.every((h) => h.termEndedOn === undefined),
        checkDay,
      ).toBe(true);
    }
  });
});
