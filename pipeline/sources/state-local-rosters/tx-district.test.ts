import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import { bodyOfficeOf } from '../../stages/local/bodies.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { txCourtName, txSurnameKey } from './tx-courts.ts';
import {
  TX_DISTRICT,
  reconcileTexasDistrictJudges,
  readTexasDistrictJudges,
  txDistrictCanvassQuote,
  txDistrictId,
  txDistrictQuote,
  txDistrictSeatLabel,
  txDistrictUrl,
  txLiveDistrictJudges,
  type TxDistrictCanvassWinner,
  type TxDistrictPendingObservation,
} from './tx-district.ts';
import {
  TX_STATUTORY,
  reconcileTexasStatutoryJudges,
  readTexasStatutoryJudges,
  txStatutoryQuote,
  txStatutorySeat,
  type TxStatutoryPendingObservation,
} from './tx-statutory.ts';
import { directoryRow, type DirectoryRow } from './types.ts';

const today = '2026-12-20';
const header = 'Court Type|Court|County|Name|Title|Address|Phone|AJR';
const single =
  'District|11th District Court|Harris|Avery A. Example|Judge|private@example.org|private|1';
const multi = 'District|21st District Court|Bastrop|Sam Sample|Judge|private|private|2';

function table(...rows: string[]) {
  return (
    '<table id="tblSearchResults">' +
    [header, ...rows]
      .map((r) => '<tr><td>' + r.replaceAll('|', '</td><td>') + '</td></tr>')
      .join('') +
    '</table>'
  );
}

function makePreviousDistrict(
  seat: string,
  county: string,
  name: string,
  readOn = '2026-12-19',
): DirectoryRow {
  const holder = txCourtName(name);
  if (!holder) throw new Error(`invalid fixture name ${name}`);
  return directoryRow({
    directory: TX_DISTRICT,
    unit: { state: 'TX', kind: 'county', name: county, county: null },
    officeTitle: 'Judge',
    seat,
    holder,
    sourceUrl: txDistrictUrl,
    readOn,
    quote: txDistrictQuote(seat, county, name),
  });
}

function makePreviousStatutory(
  seat: string,
  county: string,
  name: string,
  readOn = '2026-12-19',
): DirectoryRow {
  const holder = txCourtName(name);
  if (!holder) throw new Error(`invalid fixture name ${name}`);
  return directoryRow({
    directory: TX_STATUTORY,
    unit: { state: 'TX', kind: 'county', name: county, county: null },
    officeTitle: 'Judge',
    seat,
    holder,
    sourceUrl: txDistrictUrl,
    readOn,
    quote: txStatutoryQuote(seat, county, name),
  });
}

function streamCtx(html: string, day: string, bucket = createMemoryBucket()): RunContext {
  const bytes = Buffer.from(html, 'utf8');
  const fetcher: Pick<Fetcher, 'stream'> = {
    async stream(req, consume) {
      expect(req.transientStream).toBe(true);
      await consume(Readable.from([bytes]), {
        status: 200,
        contentType: 'text/html',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: bytes.length,
      });
      return {
        kind: 'streamed',
        status: 200,
        aborted: false,
        finalUrl: req.url,
        bytes: bytes.length,
      };
    },
  };
  return { today: day, bucket, fetcher } as unknown as RunContext;
}

function model(rowsInput: readonly DirectoryRow[]) {
  const rows = rowsInput.map(directoryHolderOf).filter((r) => r !== null);
  const state = jurisdiction('state:TX', { state: 'TX', kind: 'state', name: 'Texas' });
  const counties = ['Harris', 'Bastrop'].map((name, i) =>
    jurisdiction('census:99000' + String(i), {
      state: 'TX',
      kind: 'county',
      name: name + ' County',
      census_active: true,
    }),
  );
  const offices = ['11th', '21st'].map((label, i) =>
    office('test-trial-' + String(i), {
      jurisdiction_key: 'state:TX',
      title: 'District Judge, ' + label + ' Judicial District',
      office_type_id: 'trial-judge',
      seats: 1,
      district_key: 'county_union:TX:' + (i ? 'judicial-district-21' : 'harris-county'),
    }),
  );
  const refs = offices.map((o, i) =>
    officeRef(o.slug, {
      jurisdiction_key: 'state:TX',
      office_type_id: o.office_type_id,
      district_key: o.district_key,
      template_key: i ? 'district-judge-21' : 'district-judge-11',
    }),
  );
  return {
    today,
    checkedAt: today + 'T12:00:00.000Z',
    rows,
    units: [state, ...counties],
    refs,
    records: new Map(offices.map((o) => [o.slug, o])),
    offices: offices.map(bodyOfficeOf),
  };
}

describe('Texas district judges live register and canvass reconciliation', () => {
  it('filters live register to Judge titles only and excludes associate and visiting judges', () => {
    const html = table(
      single,
      'District|11th District Court|Harris|Jordan Associate|Associate Judge|private|private|1',
      'District|11th District Court|Harris|Casey Visitor|Visiting Judge|private|private|1',
      'District|11th District Court|Harris|Taylor Retired|Senior Judge|private|private|1',
      multi,
      'District|21st District Court|Lee|Sam Sample|Judge|private|private|2',
    );
    const live = txLiveDistrictJudges(html);
    expect(live).not.toBeNull();
    expect(live?.courts.size).toBe(2);
    expect(live?.courts.get('11')).toMatchObject({
      status: 'ok',
      rawName: 'Avery A. Example',
      surname: 'example',
    });
    expect(live?.courts.get('21')).toMatchObject({
      status: 'ok',
      rawName: 'Sam Sample',
      surname: 'sample',
    });

    // Rejects invalid ordinals, non-District rows, criminal district courts, held review seats,
    // and malformed tables.
    expect(txDistrictId('48th District Court')).toBe(null);
    expect(txDistrictId('111th District Court')).toBe('111');
    expect(txDistrictId('003rd District Court')).toBe(null);
    expect(txLiveDistrictJudges(table(single).replace('Name', 'Candidate'))).toBeNull();
    expect(txLiveDistrictJudges(table(single) + table(multi))).toBeNull();
  });

  it('matches returning judges by court number and surname even when certified canvass uses a nickname', () => {
    expect(txSurnameKey('William "Bill" Alvarez')).toBe('alvarez');
    expect(txSurnameKey('William R. Alvarez')).toBe('alvarez');
    expect(txSurnameKey("Pat O'Brien, Jr.")).toBe('obrien');

    const canvass = new Map<string, TxDistrictCanvassWinner>([
      [
        '11',
        {
          districtId: '11',
          electionDate: '2026-11-03',
          termStart: '2027-01-01',
          winnerName: 'William "Bill" Alvarez',
          sourceUrl: 'https://results.texas-election.com/static/data/election/2026/1/County.json',
        },
      ],
      [
        '21',
        {
          districtId: '21',
          electionDate: '2026-11-03',
          termStart: '2027-01-01',
          winnerName: 'Bob Sample, Jr.',
          sourceUrl: 'https://results.texas-election.com/static/data/election/2026/1/County.json',
        },
      ],
    ]);

    const html = table(
      'District|11th District Court|Harris|William R. Alvarez|Judge|private@example.org|555-0100|1',
      'District|21st District Court|Bastrop|Robert Sample Jr|Judge|private|555-0101|2',
    );
    const result = reconcileTexasDistrictJudges({
      html,
      today: '2027-01-01',
      canvass,
    });
    expect(result).not.toBeNull();
    expect(result?.rows).toHaveLength(2);
    expect(result?.replacedFromCanvass).toBe(0);
    expect(result?.rows.map((r) => [r.seat, r.holder?.full, r.sourceUrl])).toEqual([
      ['11th District Court', 'William R. Alvarez', txDistrictUrl],
      ['21st District Court', 'Robert Sample Jr', txDistrictUrl],
    ]);
    expect(JSON.stringify(result?.rows)).not.toMatch(/private|example\.org|555-0100/);
  });

  it('replaces a beaten judge on or after January 1 from certified canvass even when live register is late, while keeping outgoing judge before Jan 1', () => {
    const canvassUrl = 'https://results.texas-election.com/static/data/election/2026/1/County.json';
    const canvass = new Map<string, TxDistrictCanvassWinner>([
      [
        '11',
        {
          districtId: '11',
          electionDate: '2026-11-03',
          termStart: '2027-01-01',
          winnerName: 'Morgan Chen',
          losers: ['Avery A. Example'],
          sourceUrl: canvassUrl,
          county: 'Harris',
        },
      ],
    ]);
    const previous = [makePreviousDistrict('11th District Court', 'Harris', 'Avery A. Example')];
    const lateRegisterHtml = table(single);

    // On Dec 31, 2026: sitting incumbent stays seated (do not prematurely seat winner).
    const dec31 = reconcileTexasDistrictJudges({
      html: lateRegisterHtml,
      today: '2026-12-31',
      previous,
      canvass,
    });
    expect(dec31?.rows).toHaveLength(1);
    expect(dec31?.rows[0]?.holder?.full).toBe('Avery A. Example');
    expect(dec31?.replacedFromCanvass).toBe(0);

    // On Jan 1, 2027: certified canvass winner replaces the beaten judge even though live register is late.
    const jan1 = reconcileTexasDistrictJudges({
      html: lateRegisterHtml,
      today: '2027-01-01',
      previous,
      canvass,
    });
    expect(jan1?.rows).toHaveLength(1);
    expect(jan1?.replacedFromCanvass).toBe(1);
    expect(jan1?.rows[0]).toMatchObject({
      seat: '11th District Court',
      holder: { full: 'Morgan Chen', first: 'Morgan', last: 'Chen' },
      sourceUrl: canvassUrl,
      readOn: '2027-01-01',
      quote: txDistrictCanvassQuote('11th District Court', 'Harris', 'Morgan Chen', '2026-11-03'),
    });

    // Canvass replacement row places cleanly onto the exact single-seat state trial office.
    const placed = placeDirectoryRows({
      ...model(jan1?.rows ?? []),
      today: '2027-01-01',
      checkedAt: '2027-01-01T12:00:00.000Z',
    });
    expect(placed.holdings).toHaveLength(1);
    expect(placed.holdings[0]).toMatchObject({
      officeKey: 'test-trial-0',
      name: 'Morgan Chen',
      proof: { source_url: canvassUrl },
    });
  });

  it('survives 503 and 506 court counts without whole-state failure and keeps last good row on single-court error', async () => {
    const letters = (index: number) => {
      const a = String.fromCharCode(65 + Math.floor(index / 26));
      const b = String.fromCharCode(97 + (index % 26));
      return a + b;
    };
    const buildDistrictRows = (count: number) => {
      const rows: string[] = [];
      let n = 1;
      while (rows.length < count) {
        const seat = txDistrictSeatLabel(String(n));
        if (txDistrictId(seat) !== null) {
          const suffix = letters(rows.length);
          rows.push(`District|${seat}|Harris|Avery ${suffix}example|Judge|x|y|1`);
        }
        n += 1;
      }
      return rows;
    };

    for (const count of [503, 506]) {
      const lines = buildDistrictRows(count);
      const html = table(...lines);
      const bucket = createMemoryBucket();
      // Day 1 records pending observations; Day 2 confirms all courts via two agreeing daily reads.
      const day1 = await readTexasDistrictJudges(streamCtx(html, '2027-01-01', bucket));
      expect(day1.kind).toBe('ok');
      const day2 = await readTexasDistrictJudges(streamCtx(html, '2027-01-02', bucket));
      expect(day2.kind).toBe('ok');
      if (day2.kind === 'ok') {
        expect(day2.rows).toHaveLength(count);
      }
    }

    // Per-court error: court 11 has conflicting judge rows, court 21 is healthy.
    // Must keep last good row & original read date for court 11 without failing the state.
    const previous = [
      makePreviousDistrict('11th District Court', 'Harris', 'Avery A. Example', '2026-12-28'),
      makePreviousDistrict('21st District Court', 'Bastrop', 'Sam Sample', '2026-12-28'),
    ];
    const conflictedHtml = table(single, single.replace('Example', 'Conflict'), multi);
    const rec = reconcileTexasDistrictJudges({
      html: conflictedHtml,
      today: '2027-01-02',
      previous,
    });
    expect(rec).not.toBeNull();
    expect(rec?.courtErrors).toBe(1);
    expect(rec?.preservedPrevious).toBe(1);
    expect(rec?.rows).toHaveLength(2);
    const court11 = rec?.rows.find((r) => r.seat === '11th District Court');
    const court21 = rec?.rows.find((r) => r.seat === '21st District Court');
    expect(court11?.holder?.full).toBe('Avery A. Example');
    expect(court11?.readOn).toBe('2026-12-28');
    expect(court21?.holder?.full).toBe('Sam Sample');
    expect(court21?.readOn).toBe('2027-01-02');
  });

  it('places only on the exact single-seat state trial court, including multi-county districts', () => {
    const pending = new Map<string, TxDistrictPendingObservation>([
      [
        '11',
        {
          seat: '11th District Court',
          county: 'Harris',
          name: 'Avery A. Example',
          surname: 'example',
          readOn: '2026-12-19',
        },
      ],
      [
        '21',
        {
          seat: '21st District Court',
          county: 'Bastrop',
          name: 'Sam Sample',
          surname: 'sample',
          readOn: '2026-12-19',
        },
      ],
    ]);
    const rec = reconcileTexasDistrictJudges({ html: table(single, multi), today, pending });
    const m = model(rec?.rows ?? []);
    expect(placeDirectoryRows(m).holdings.map((h) => h.officeKey)).toEqual(
      m.offices.map((o) => o.slug),
    );
    for (const change of [
      { jurisdiction_key: 'state:OK' },
      { template_key: 'district-judge-12' },
      { seats: 2 },
      { district_key: 'county_union:TX:judicial-district-2' },
      { office_type_id: 'county-executive' },
      { county_geoid: '48001' },
    ]) {
      expect(
        placeDirectoryRows({ ...m, refs: m.refs.map((r) => ({ ...r, ...change })) }).holdings,
      ).toEqual([]);
    }
    for (const change of [
      { quote: 'Judge' },
      { source_url: 'https://example.org/' },
      { term_start: '2026' },
      { read_on: '2026-12-21' },
      { first: 'Other' },
      { office_title: 'County Judge' },
    ]) {
      expect(
        placeDirectoryRows({ ...m, rows: m.rows.map((r) => ({ ...r, ...change })) }).holdings,
      ).toEqual([]);
    }
    expect(placeDirectoryRows({ ...m, today: '2026-12-28' }).holdings).toHaveLength(2);
    for (const input of [
      { rows: m.rows.concat(m.rows) },
      { refs: m.refs.concat(m.refs) },
      { units: m.units.slice(1) },
      { today: '2028-11-07' },
    ]) {
      expect(placeDirectoryRows({ ...m, ...input }).holdings).toEqual([]);
    }
  });

  it('stops before fetching after the district court period ends and rejects malformed HTML tables', async () => {
    expect((await readTexasDistrictJudges({ today: '2028-11-07' } as RunContext)).kind).toBe(
      'not_found',
    );
    const ctx = {
      today,
      fetcher: {
        async stream(
          req: { url: string; transientStream: boolean },
          consume: (b: Uint8Array[]) => Promise<void>,
        ) {
          expect(req.transientStream).toBe(true);
          await consume([Uint8Array.of(2)]);
          return { kind: 'streamed', status: 200, aborted: false, finalUrl: req.url };
        },
      },
    } as unknown as RunContext;
    expect((await readTexasDistrictJudges(ctx)).kind).toBe('format');
  });
});

describe('Texas statutory county courts two-daily-read and name-by-name placement', () => {
  const lawOne =
    'County|County Court at Law No. 1|Harris|Jordan Sample|Judge|private@example.org|private|1';
  const lawTwo =
    'County|County Court at Law No. 2|Harris|Morgan Example|Judge|private@example.org|private|1';
  const assocLawOne =
    'County|County Court at Law No. 1|Harris|Casey Assoc|Associate Judge|private|private|1';
  const visitingLawTwo =
    'County|County Court at Law No. 2|Harris|Riley Visit|Visiting Judge|private|private|1';

  it('accepts statutory county judges via two agreeing daily reads and excludes associate and visiting judges', async () => {
    const html = table(lawOne, assocLawOne, lawTwo, visitingLawTwo);
    const bucket = createMemoryBucket();

    // Day 1 records pending observations without prematurely emitting unconfirmed names.
    const day1 = await readTexasStatutoryJudges(streamCtx(html, '2027-01-01', bucket));
    expect(day1.kind).toBe('ok');
    if (day1.kind === 'ok') {
      expect(day1.rows).toHaveLength(0);
    }

    // Same-day repeat does NOT confirm; requires a distinct later day.
    const sameDay = await readTexasStatutoryJudges(streamCtx(html, '2027-01-01', bucket));
    expect(sameDay.kind).toBe('ok');
    if (sameDay.kind === 'ok') {
      expect(sameDay.rows).toHaveLength(0);
    }

    // Day 2 agrees with Day 1 -> both regular judges accepted, zero PII, associate/visiting excluded.
    const day2 = await readTexasStatutoryJudges(streamCtx(html, '2027-01-02', bucket));
    expect(day2.kind).toBe('ok');
    if (day2.kind === 'ok') {
      expect(day2.rows).toHaveLength(2);
      expect(day2.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
        ['County Court at Law No. 1', 'Jordan Sample'],
        ['County Court at Law No. 2', 'Morgan Example'],
      ]);
      expect(JSON.stringify(day2.rows)).not.toMatch(/private|Assoc|Visit/);
    }

    expect((await readTexasStatutoryJudges({ today: '2028-11-07' } as RunContext)).kind).toBe(
      'not_found',
    );
    expect(txStatutorySeat('County Court at Law No. 2 & Probate Court')).toBeNull();
  });

  it('places statutory county judges name by name rather than all-or-nothing across the whole bench', () => {
    // Only seat 1 is confirmed via two daily reads; seat 2 is vacant / errored in today's table.
    const pending = new Map<string, TxStatutoryPendingObservation>([
      [
        'Harris|County Court at Law No. 1',
        {
          county: 'Harris',
          seat: 'County Court at Law No. 1',
          name: 'Jordan Sample',
          readOn: '2027-01-01',
        },
      ],
    ]);
    const partialHtml = table(
      lawOne,
      'County|County Court at Law No. 2|Harris|Vacant|Judge|private|private|1',
    );
    const data = reconcileTexasStatutoryJudges({
      html: partialHtml,
      today: '2027-01-02',
      pending,
    });
    expect(data?.rows).toHaveLength(1);
    expect(data?.seatErrors).toBe(1);

    const rows = (data?.rows ?? []).map(directoryHolderOf).filter((r) => r !== null);
    const o = office('test-law', {
      jurisdiction_key: 'state:TX',
      title: 'Harris County Court at Law Judge',
      office_type_id: 'trial-judge',
      seats: 2,
      district_key: 'county_union:TX:harris-county',
    });
    const ref = officeRef(o.slug, {
      jurisdiction_key: o.jurisdiction_key,
      office_type_id: o.office_type_id,
      district_key: o.district_key,
      seats: o.seats,
      template_key: 'county-court-at-law-harris',
    });
    const m = {
      ...model([]),
      today: '2027-01-02',
      checkedAt: '2027-01-02T12:00:00.000Z',
      rows,
      offices: [bodyOfficeOf(o)],
      refs: [ref],
      records: new Map([[o.slug, o]]),
    };

    // 1 of 2 seats places cleanly name by name instead of dropping the whole bench!
    expect(placeDirectoryRows(m).holdings.map((h) => [h.seatLabel, h.name])).toEqual([
      ['County Court at Law No. 1', 'Jordan Sample'],
    ]);

    // Preserving last good row for seat 2 when seat 2 errors keeps both seats seated.
    const withPrev = reconcileTexasStatutoryJudges({
      html: partialHtml,
      today: '2027-01-02',
      previous: [
        makePreviousStatutory(
          'County Court at Law No. 2',
          'Harris',
          'Morgan Example',
          '2026-12-30',
        ),
      ],
      pending,
    });
    expect(withPrev?.rows).toHaveLength(2);
    expect(withPrev?.rows.find((r) => r.seat === 'County Court at Law No. 2')?.readOn).toBe(
      '2026-12-30',
    );

    // Invalid configs still fail closed.
    for (const input of [
      { rows: rows.concat(rows) },
      { refs: [{ ...ref, seats: 1 }] },
      { refs: [{ ...ref, district_key: 'county_union:TX:dallas-county' }] },
      { refs: [{ ...ref, template_key: 'probate-court-harris' }] },
      { refs: [ref, ref] },
      { records: new Map([[o.slug, { ...o, placeholder: true }]]) },
    ]) {
      expect(placeDirectoryRows({ ...m, ...input }).holdings).toEqual([]);
    }
  });
});
