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
  TX_SOS_CANVASS_2026_URL,
  TX_SOS_CANVASS_MIN_COURTS,
  TxCanvassFormatError,
  isTxDistrictCanvassUrl,
  isTxVacantName,
  isWithinTxCanvassHandoverWindow,
  loadTxSosDistrictCanvass,
  parseTxDistrictCanvassPages,
  parseTxDistrictCanvassText,
  reconcileTexasDistrictJudges,
  readTexasDistrictJudges,
  txDistrictCanvassQuote,
  txDistrictId,
  txDistrictQuote,
  txDistrictSeatLabel,
  txDistrictUrl,
  txLiveDistrictJudges,
  type TxCanvassPdfItem,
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
      if (req.url === TX_SOS_CANVASS_2026_URL) {
        return {
          kind: 'streamed',
          status: 404,
          aborted: false,
          finalUrl: req.url,
          bytes: 0,
        };
      }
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

    // Accepts previously held districts (48, 67, 96, 236, 366, 401, 471), 1A, Second 25th, and
    // county-qualified criminal district courts while rejecting invalid ordinals and unqualified criminal courts.
    expect(txDistrictId('48th District Court')).toBe('48');
    expect(txDistrictId('67th District Court')).toBe('67');
    expect(txDistrictId('96th District Court')).toBe('96');
    expect(txDistrictId('236th District Court')).toBe('236');
    expect(txDistrictId('366th District Court')).toBe('366');
    expect(txDistrictId('401st District Court')).toBe('401');
    expect(txDistrictId('471st District Court')).toBe('471');
    expect(txDistrictId('1A District Court')).toBe('1-a');
    expect(txDistrictId('2nd 25th District Court')).toBe('second-25');
    expect(txDistrictId('Criminal District Court', 'Dallas')).toBe('criminal-of-dallas-county');
    expect(txDistrictId('Criminal District Court No. 2', 'Dallas')).toBe(
      'dallas-county-criminal-no-2',
    );
    expect(txDistrictId('Criminal District Court No. 2', 'Tarrant')).toBe(
      'tarrant-county-criminal-no-2',
    );
    expect(txDistrictId('Criminal District Court No. 1', 'El Paso')).toBe(
      'el-paso-county-criminal-no-1',
    );
    expect(txDistrictId('Criminal District Court', 'Jefferson')).toBe(
      'criminal-of-jefferson-county',
    );
    expect(txDistrictId('Criminal District Court No. 2')).toBe(null);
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

  it('limits certified canvass overrides to 60 days after termStart and falls through cleanly on unaccepted URLs', () => {
    expect(isWithinTxCanvassHandoverWindow('2027-01-01', '2027-01-01')).toBe(true);
    expect(isWithinTxCanvassHandoverWindow('2027-03-02', '2027-01-01')).toBe(true);
    expect(isWithinTxCanvassHandoverWindow('2027-03-03', '2027-01-01')).toBe(false);
    expect(isWithinTxCanvassHandoverWindow('2028-01-01', '2023-01-01')).toBe(false);

    // On 2028-01-01, a certified 2022 winner MUST NOT override the live register judge.
    const canvass2022 = new Map<string, TxDistrictCanvassWinner>([
      [
        '11',
        {
          districtId: '11',
          electionDate: '2022-11-08',
          termStart: '2023-01-01',
          winnerName: 'Old Winner',
          losers: ['Ancient Judge'],
          sourceUrl: 'https://results.texas-election.com/static/data/election/2022/1/County.json',
          county: 'Harris',
        },
      ],
    ]);
    const live2028Html = table(
      'District|11th District Court|Harris|Jordan Morales|Judge|private|private|1',
    );
    const prev2028 = [
      makePreviousDistrict('11th District Court', 'Harris', 'Jordan Morales', '2027-12-31'),
    ];
    const rec2028 = reconcileTexasDistrictJudges({
      html: live2028Html,
      today: '2028-01-01',
      previous: prev2028,
      canvass: canvass2022,
    });
    expect(rec2028?.replacedFromCanvass).toBe(0);
    expect(rec2028?.rows).toHaveLength(1);
    expect(rec2028?.rows[0]?.holder?.full).toBe('Jordan Morales');
    expect(rec2028?.rows[0]?.sourceUrl).toBe(txDistrictUrl);

    // Within 60 days (2027-01-20), once the live register has already transitioned to the winner
    // and subsequently lists a new appointee, the winner must NOT override the appointee.
    const canvass2026 = new Map<string, TxDistrictCanvassWinner>([
      [
        '11',
        {
          districtId: '11',
          electionDate: '2026-11-03',
          termStart: '2027-01-01',
          winnerName: 'Morgan Chen',
          losers: ['Avery A. Example'],
          sourceUrl: TX_SOS_CANVASS_2026_URL,
          county: 'Harris',
        },
      ],
    ]);
    const prevWinnerLive = [
      makePreviousDistrict('11th District Court', 'Harris', 'Morgan Chen', '2027-01-10'),
    ];
    const appointeeHtml = table(
      'District|11th District Court|Harris|Taylor Appointee|Judge|private|private|1',
    );
    const appointeeDay1 = reconcileTexasDistrictJudges({
      html: appointeeHtml,
      today: '2027-01-20',
      previous: prevWinnerLive,
      canvass: canvass2026,
    });
    expect(appointeeDay1?.replacedFromCanvass).toBe(0);
    expect(appointeeDay1?.nextPending.get('11')?.surname).toBe('appointee');
    const appointeeDay2 = reconcileTexasDistrictJudges({
      html: appointeeHtml,
      today: '2027-01-21',
      previous: appointeeDay1?.rows,
      pending: appointeeDay1?.nextPending,
      canvass: canvass2026,
    });
    expect(appointeeDay2?.replacedFromCanvass).toBe(0);
    expect(appointeeDay2?.rows[0]?.holder?.full).toBe('Taylor Appointee');

    // When the canvass winner URL is not accepted, fall through to the normal path instead of
    // dropping the court.
    const unacceptedCanvass = new Map<string, TxDistrictCanvassWinner>([
      [
        '11',
        {
          districtId: '11',
          electionDate: '2026-11-03',
          termStart: '2027-01-01',
          winnerName: 'Morgan Chen',
          losers: ['Avery A. Example'],
          sourceUrl: 'https://untrusted.example.org/canvass.pdf',
          county: 'Harris',
        },
      ],
    ]);
    const fallthrough = reconcileTexasDistrictJudges({
      html: table(single),
      today: '2027-01-01',
      previous: [makePreviousDistrict('11th District Court', 'Harris', 'Avery A. Example')],
      canvass: unacceptedCanvass,
    });
    expect(fallthrough?.replacedFromCanvass).toBe(0);
    expect(fallthrough?.rows).toHaveLength(1);
    expect(fallthrough?.rows[0]?.holder?.full).toBe('Avery A. Example');
    expect(fallthrough?.rows[0]?.sourceUrl).toBe(txDistrictUrl);
  });

  it('gives Position Vacant its own vacant status and drops the stored judge on the second equal daily read', () => {
    expect(isTxVacantName('Position Vacant')).toBe(true);
    expect(isTxVacantName('Vacant')).toBe(true);
    expect(isTxVacantName('Avery A. Example')).toBe(false);

    const vacantHtml = table(
      'District|11th District Court|Harris|Position Vacant|Judge|private|private|1',
      multi,
    );
    const live = txLiveDistrictJudges(vacantHtml);
    expect(live?.courts.get('11')).toEqual({
      status: 'vacant',
      id: '11',
      seat: '11th District Court',
      county: 'Harris',
      rawName: 'Position Vacant',
    });

    const previous = [
      makePreviousDistrict('11th District Court', 'Harris', 'Avery A. Example', '2028-09-30'),
      makePreviousDistrict('21st District Court', 'Bastrop', 'Sam Sample', '2028-09-30'),
    ];

    // Day 1 (2028-10-01): vacant status (not error), preserves previous row pending second read.
    const day1 = reconcileTexasDistrictJudges({
      html: vacantHtml,
      today: '2028-10-01',
      previous,
    });
    expect(day1?.courtErrors).toBe(0);
    expect(day1?.vacantCourts).toBe(1);
    expect(day1?.rows).toHaveLength(2);
    expect(day1?.nextPending.get('11')?.vacant).toBe(true);

    // Same-day repeat does not drop the stored row yet.
    const sameDay = reconcileTexasDistrictJudges({
      html: vacantHtml,
      today: '2028-10-01',
      previous: day1?.rows,
      pending: day1?.nextPending,
    });
    expect(sameDay?.rows).toHaveLength(2);

    // Day 2 (2028-10-02): second agreeing daily read drops the old judge cleanly.
    const day2 = reconcileTexasDistrictJudges({
      html: vacantHtml,
      today: '2028-10-02',
      previous: day1?.rows,
      pending: day1?.nextPending,
    });
    expect(day2?.courtErrors).toBe(0);
    expect(day2?.vacantCourts).toBe(1);
    expect(day2?.rows.map((r) => r.seat)).toEqual(['21st District Court']);

    // A vacant court with a certified Nov 2026 canvass winner on Jan 1 still gets its county from
    // the live vacant row and seats the winner cleanly.
    const vacantCanvass = new Map<string, TxDistrictCanvassWinner>([
      [
        '11',
        {
          districtId: '11',
          electionDate: '2026-11-03',
          termStart: '2027-01-01',
          winnerName: 'Morgan Chen',
          sourceUrl: TX_SOS_CANVASS_2026_URL,
        },
      ],
    ]);
    const seatedFromVacant = reconcileTexasDistrictJudges({
      html: vacantHtml,
      today: '2027-01-01',
      canvass: vacantCanvass,
    });
    expect(seatedFromVacant?.replacedFromCanvass).toBe(1);
    expect(seatedFromVacant?.rows.find((r) => r.seat === '11th District Court')).toMatchObject({
      holder: { full: 'Morgan Chen' },
      unit: { name: 'Harris' },
      sourceUrl: TX_SOS_CANVASS_2026_URL,
    });

    // Unreadable name still errors and keeps the stored row.
    const unreadableHtml = table(
      'District|11th District Court|Harris|??? Unreadable|Judge|private|private|1',
      multi,
    );
    const errored = reconcileTexasDistrictJudges({
      html: unreadableHtml,
      today: '2028-10-02',
      previous,
    });
    expect(errored?.courtErrors).toBe(1);
    expect(errored?.vacantCourts).toBe(0);
    expect(errored?.rows).toHaveLength(2);
  });

  it('accepts and parses certified Texas Secretary of State canvass PDFs without depending on stage 7 results', async () => {
    expect(isTxDistrictCanvassUrl(TX_SOS_CANVASS_2026_URL)).toBe(true);
    expect(
      isTxDistrictCanvassUrl(
        'https://results.texas-election.com/static/data/election/2026/1/County.json',
      ),
    ).toBe(true);
    expect(
      isTxDistrictCanvassUrl('https://www.sos.texas.gov/elections/forms/pol-sub/2-3f.pdf'),
    ).toBe(false);
    expect(isTxDistrictCanvassUrl('https://example.org/canvass.pdf')).toBe(false);
    expect(
      isTxDistrictCanvassUrl(
        'http://www.sos.texas.gov/sites/default/files/form-library/documents/governor-statement-of-canvass-nov-3-2026-general-elec.pdf',
      ),
    ).toBe(false);

    const realisticCanvassText = [
      "GOVERNOR'S STATEMENT OF CANVASS",
      'OFFICIAL CANVASS REPORT — NOVEMBER 3, 2026 GENERAL ELECTION',
      'STATE OF TEXAS - SECRETARY OF STATE',
      '',
      'DISTRICT JUDGE, 11TH JUDICIAL DISTRICT',
      'Candidate Party Early Voting Election Day Total Votes Percent',
      'Morgan Chen DEM 82,110 63,120 145,230 54.12%',
      'Avery A. Example (I) REP 70,005 53,105 123,110 45.88%',
      'Total Votes Cast 268,340 100.00%',
      '',
      'DISTRICT JUDGE, 21ST JUDICIAL DISTRICT',
      'REP William "Bill" Alvarez 84,210 100.00%',
      'Race Total 84,210',
      '',
      'DISTRICT JUDGE, 48TH JUDICIAL DISTRICT',
      'Held Review Candidate REP 99,000 100.00%',
      '',
      'CRIMINAL DISTRICT JUDGE, CRIMINAL DISTRICT COURT NO. 1',
      'Skip Criminal Judge DEM 110,000 100.00%',
      '',
      'DISTRICT JUDGE, 231ST JUDICIAL DISTRICT - UNEXPIRED TERM',
      'Jordan Rivera (D) 91,420 51.40%',
      'Casey Brooks (R) 86,440 48.60%',
      'Total Votes 177,860',
    ].join('\n');

    const winners = parseTxDistrictCanvassText(realisticCanvassText, {
      sourceUrl: TX_SOS_CANVASS_2026_URL,
    });
    expect([...winners.keys()].sort((a, b) => Number(a) - Number(b))).toEqual([
      '11',
      '21',
      '48',
      '231',
    ]);
    expect(winners.get('11')).toEqual({
      districtId: '11',
      electionDate: '2026-11-03',
      termStart: '2027-01-01',
      winnerName: 'Morgan Chen',
      losers: ['Avery A. Example'],
      sourceUrl: TX_SOS_CANVASS_2026_URL,
    });
    expect(winners.get('21')?.winnerName).toBe('William "Bill" Alvarez');
    expect(winners.get('231')?.winnerName).toBe('Jordan Rivera');

    // Unofficial reports are rejected.
    expect(
      parseTxDistrictCanvassText(
        realisticCanvassText.replace('OFFICIAL CANVASS REPORT', 'UNOFFICIAL ELECTION NIGHT REPORT'),
        { sourceUrl: TX_SOS_CANVASS_2026_URL },
      ).size,
    ).toBe(0);

    // End-to-end readTexasDistrictJudges loads winners directly from the SOS canvass PDF even
    // when stage 7 has no certified results, replaces the beaten judge on 2027-01-01, and places
    // cleanly onto the district court office.
    const lateHtml = table(
      single,
      'District|21st District Court|Bastrop|William R. Alvarez|Judge|private|private|2',
    );
    const pdfBytes = Buffer.from('%PDF-1.4\nmock', 'ascii');
    const htmlBytes = Buffer.from(lateHtml, 'utf8');
    const fetcher: Pick<Fetcher, 'stream'> = {
      async stream(req, consume) {
        const body = req.url === TX_SOS_CANVASS_2026_URL ? pdfBytes : htmlBytes;
        await consume(Readable.from([body]), {
          status: 200,
          contentType: req.url === TX_SOS_CANVASS_2026_URL ? 'application/pdf' : 'text/html',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: body.length,
        });
        return {
          kind: 'streamed',
          status: 200,
          aborted: false,
          finalUrl: req.url,
          bytes: body.length,
        };
      },
    };
    const fakePages = [
      realisticCanvassText.split('\n').map((str, i) => ({
        str,
        x: 36,
        y: 750 - i * 14,
        width: 400,
      })),
    ];
    const ctx = {
      today: '2027-01-01',
      bucket: createMemoryBucket(),
      fetcher,
    } as unknown as RunContext;

    const loadedCanvass = await loadTxSosDistrictCanvass(ctx, {
      readPdf: () => Promise.resolve(fakePages),
      minCourts: 1,
    });
    expect(loadedCanvass.get('11')?.winnerName).toBe('Morgan Chen');

    const read = await readTexasDistrictJudges(ctx, {
      previous: [makePreviousDistrict('11th District Court', 'Harris', 'Avery A. Example')],
      canvassPdf: { readPdf: () => Promise.resolve(fakePages), minCourts: 1 },
    });
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      const court11 = read.rows.find((r) => r.seat === '11th District Court');
      const court21 = read.rows.find((r) => r.seat === '21st District Court');
      expect(court11?.holder?.full).toBe('Morgan Chen');
      expect(court11?.sourceUrl).toBe(TX_SOS_CANVASS_2026_URL);
      expect(court21?.holder?.full).toBe('William R. Alvarez');
      expect(court21?.sourceUrl).toBe(txDistrictUrl);

      const placed = placeDirectoryRows({
        ...model(read.rows),
        today: '2027-01-01',
        checkedAt: '2027-01-01T12:00:00.000Z',
      });
      expect(placed.holdings).toHaveLength(2);
      expect(placed.holdings.find((h) => h.officeKey === 'test-trial-0')).toMatchObject({
        name: 'Morgan Chen',
        proof: { source_url: TX_SOS_CANVASS_2026_URL },
      });
    }
  });

  it('parses sideways (90-degree rotated) Texas SOS canvass PDF pages by column and fails loudly below 200 courts', async () => {
    const rotatedHeader = (): TxCanvassPdfItem[] => [
      { str: 'Texas Secretary of State', x: 31.1, y: 235.4, width: 124, rotated: true },
      { str: 'Official Canvass Report', x: 65.1, y: 235.8, width: 123, rotated: true },
      { str: '2026 NOVEMBER GENERAL ELECTION', x: 82.1, y: 184.3, width: 226, rotated: true },
      { str: 'November 03, 2026', x: 99.1, y: 248.3, width: 98, rotated: true },
      { str: 'OFFICE NAME', x: 127.5, y: 20, width: 71, rotated: true },
      { str: 'CANVASS', x: 129.1, y: 292.8, width: 47, rotated: true },
      { str: 'VOTES', x: 140.8, y: 306.1, width: 34, rotated: true },
      { str: 'CANVASS', x: 129.1, y: 376.8, width: 47, rotated: true },
      { str: 'PERCENT', x: 140.8, y: 376.2, width: 48, rotated: true },
      { str: 'VOTER', x: 123.3, y: 481.4, width: 36, rotated: true },
      { str: 'REGISTRATION', x: 135, y: 439.2, width: 78, rotated: true },
      { str: 'COUNT', x: 146.6, y: 480.9, width: 36, rotated: true },
      { str: 'TURNOUT', x: 127.5, y: 525, width: 50, rotated: true },
    ];

    // Sanitized coordinates matching the real 92-page Texas Secretary of State canvass layout:
    // portrait cover page + sideways tabular pages with wrapped headings, wrapped surnames,
    // wrapped (I) markers, cross-page contest continuation, and excluded criminal/review courts.
    const coverPage: TxCanvassPdfItem[] = [
      { str: 'THE STATE OF TEXAS', x: 247.9, y: 635.4, width: 128 },
      {
        str: 'STATEMENT OF CANVASS FOR THE GENERAL ELECTION',
        x: 145.7,
        y: 621.3,
        width: 333,
      },
      { str: 'FOR STATE AND DISTRICT OFFICERS', x: 203.6, y: 607.1, width: 217 },
      { str: 'HELD ON NOVEMBER 3, 2026', x: 229.7, y: 593, width: 164 },
    ];

    const page1: TxCanvassPdfItem[] = [
      ...rotatedHeader(),
      // Contested race where the sitting incumbent (I) loses.
      {
        str: 'DISTRICT JUDGE, 502ND JUDICIAL DISTRICT',
        x: 176.3,
        y: 20,
        width: 221,
        rotated: true,
      },
      { str: '19,041,684', x: 176.3, y: 472, width: 45, rotated: true },
      { str: '1.68 %', x: 176.3, y: 545, width: 30, rotated: true },
      { str: 'MORGAN CHEN', x: 207.3, y: 20, width: 88, rotated: true },
      { str: 'DEM', x: 207.3, y: 202, width: 22, rotated: true },
      { str: '189,433', x: 207.3, y: 307.5, width: 33, rotated: true },
      { str: '59.16 %', x: 207.3, y: 390.7, width: 33, rotated: true },
      { str: 'AVERY EXAMPLE (I)', x: 229.3, y: 20, width: 98, rotated: true },
      { str: 'REP', x: 229.3, y: 202, width: 18, rotated: true },
      { str: '130,748', x: 229.3, y: 307.5, width: 33, rotated: true },
      { str: '40.84 %', x: 229.3, y: 390.7, width: 33, rotated: true },
      { str: 'Total', x: 258.7, y: 173, width: 27, rotated: true },
      { str: '320,181', x: 258.7, y: 301, width: 39, rotated: true },
      // Unexpired term wrapped heading + wrapped candidate surname on next row.
      {
        str: 'DISTRICT JUDGE, 213TH JUDICIAL DISTRICT -',
        x: 281.3,
        y: 20,
        width: 225,
        rotated: true,
      },
      { str: '19,041,684', x: 281.3, y: 472, width: 45, rotated: true },
      { str: '2.06 %', x: 281.3, y: 545, width: 30, rotated: true },
      { str: 'UNEXPIRED TERM', x: 292.9, y: 20, width: 86, rotated: true },
      { str: 'JORDAN "JO" ALVAREZ', x: 312.3, y: 20, width: 145, rotated: true },
      { str: 'DEM', x: 312.3, y: 202, width: 22, rotated: true },
      { str: '215,900', x: 312.3, y: 307.5, width: 33, rotated: true },
      { str: '55.00 %', x: 312.3, y: 390.7, width: 33, rotated: true },
      { str: 'RAMIREZ', x: 323.9, y: 20, width: 55, rotated: true },
      { str: 'CASEY BROOKS', x: 344.3, y: 20, width: 90, rotated: true },
      { str: 'REP', x: 344.3, y: 202, width: 18, rotated: true },
      { str: '176,600', x: 344.3, y: 307.5, width: 33, rotated: true },
      { str: '45.00 %', x: 344.3, y: 390.7, width: 33, rotated: true },
      { str: 'Total', x: 373.7, y: 173, width: 27, rotated: true },
      { str: '392,500', x: 373.7, y: 301, width: 39, rotated: true },
      // Wrapped (I) on next row.
      {
        str: 'DISTRICT JUDGE, 225TH JUDICIAL DISTRICT',
        x: 396.3,
        y: 20,
        width: 221,
        rotated: true,
      },
      { str: '19,041,684', x: 396.3, y: 472, width: 45, rotated: true },
      { str: '3.32 %', x: 396.3, y: 545, width: 30, rotated: true },
      { str: 'TAYLOR VASQUEZ HORTON', x: 427.3, y: 20, width: 158, rotated: true },
      { str: 'DEM', x: 427.3, y: 202, width: 22, rotated: true },
      { str: '432,831', x: 427.3, y: 307.5, width: 33, rotated: true },
      { str: '100.00 %', x: 427.3, y: 385.7, width: 38, rotated: true },
      { str: '(I)', x: 438.9, y: 20, width: 11, rotated: true },
      { str: 'Total', x: 468.7, y: 173, width: 27, rotated: true },
      { str: '432,831', x: 468.7, y: 301, width: 39, rotated: true },
      // Contest heading at the bottom of page 1 whose candidate appears at the top of page 2.
      { str: 'DISTRICT JUDGE, 75TH JUDICIAL DISTRICT', x: 757.3, y: 20, width: 221, rotated: true },
      { str: '19,041,684', x: 757.3, y: 472, width: 45, rotated: true },
      { str: '0.10 %', x: 757.3, y: 545, width: 30, rotated: true },
      { str: 'Page 45 of 90', x: 816.1, y: 260.3, width: 65, rotated: true },
      { str: '12/02/2026 09:21 AM', x: 819.2, y: 20, width: 90, rotated: true },
    ];

    const page2: TxCanvassPdfItem[] = [
      ...rotatedHeader(),
      // Continuation of 75th District Court from page 1.
      { str: 'RILEY MERCER (I)', x: 176.3, y: 20, width: 96, rotated: true },
      { str: 'REP', x: 176.3, y: 202, width: 18, rotated: true },
      { str: '19,365', x: 176.3, y: 312.5, width: 28, rotated: true },
      { str: '100.00 %', x: 176.3, y: 385.7, width: 38, rotated: true },
      { str: 'Total', x: 205.7, y: 173, width: 27, rotated: true },
      { str: '19,365', x: 205.7, y: 307, width: 33, rotated: true },
      // Excluded Criminal District Judge.
      { str: 'CRIMINAL DISTRICT JUDGE DALLAS COUNTY', x: 228.3, y: 20, width: 221, rotated: true },
      { str: '19,041,684', x: 228.3, y: 472, width: 45, rotated: true },
      { str: '2.65 %', x: 228.3, y: 545, width: 30, rotated: true },
      { str: 'NUMBER 1', x: 239.9, y: 20, width: 55, rotated: true },
      { str: 'SKIP CRIMINAL', x: 259.3, y: 20, width: 90, rotated: true },
      { str: 'DEM', x: 259.3, y: 202, width: 22, rotated: true },
      { str: '505,474', x: 259.3, y: 307.5, width: 33, rotated: true },
      { str: 'Total', x: 288.7, y: 173, width: 27, rotated: true },
      { str: '505,474', x: 288.7, y: 301, width: 39, rotated: true },
    ];

    const parsed = parseTxDistrictCanvassPages([coverPage, page1, page2], {
      sourceUrl: TX_SOS_CANVASS_2026_URL,
    });
    expect([...parsed.keys()].sort((a, b) => Number(a) - Number(b))).toEqual([
      '75',
      '213',
      '225',
      '502',
    ]);
    expect(parsed.get('502')).toEqual({
      districtId: '502',
      electionDate: '2026-11-03',
      termStart: '2027-01-01',
      winnerName: 'MORGAN CHEN',
      losers: ['AVERY EXAMPLE'],
      sourceUrl: TX_SOS_CANVASS_2026_URL,
    });
    expect(parsed.get('213')?.winnerName).toBe('JORDAN "JO" ALVAREZ RAMIREZ');
    expect(parsed.get('213')?.losers).toEqual(['CASEY BROOKS']);
    expect(parsed.get('225')?.winnerName).toBe('TAYLOR VASQUEZ HORTON');
    expect(parsed.get('75')?.winnerName).toBe('RILEY MERCER');

    // Also auto-detects sideways layout even when items omit the explicit `rotated` flag.
    const withoutRotatedFlag = [coverPage, page1, page2].map((pg) =>
      pg.map(({ str, x, y, width }) => ({ str, x, y, width })),
    );
    expect(
      parseTxDistrictCanvassPages(withoutRotatedFlag, { sourceUrl: TX_SOS_CANVASS_2026_URL }).size,
    ).toBe(4);

    // Fails loudly when fewer than TX_SOS_CANVASS_MIN_COURTS (200) courts are read!
    const pdfBytes = Buffer.from('%PDF-1.4\nmock', 'ascii');
    const htmlBytes = Buffer.from(table(single), 'utf8');
    const fetcher: Pick<Fetcher, 'stream'> = {
      async stream(req, consume) {
        const body = req.url === TX_SOS_CANVASS_2026_URL ? pdfBytes : htmlBytes;
        await consume(Readable.from([body]), {
          status: 200,
          contentType: req.url === TX_SOS_CANVASS_2026_URL ? 'application/pdf' : 'text/html',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: body.length,
        });
        return {
          kind: 'streamed',
          status: 200,
          aborted: false,
          finalUrl: req.url,
          bytes: body.length,
        };
      },
    };
    const ctx = {
      today: '2027-01-01',
      bucket: createMemoryBucket(),
      fetcher,
    } as unknown as RunContext;

    await expect(
      loadTxSosDistrictCanvass(ctx, { readPdf: () => Promise.resolve([coverPage, page1, page2]) }),
    ).rejects.toThrow(TxCanvassFormatError);

    const failedRead = await readTexasDistrictJudges(ctx, {
      canvassPdf: { readPdf: () => Promise.resolve([coverPage, page1, page2]) },
    });
    expect(failedRead).toEqual({
      kind: 'format',
      directory: TX_DISTRICT,
      url: TX_SOS_CANVASS_2026_URL,
    });

    // Succeeds cleanly with default minCourts (200) once >= 200 sideways courts are present.
    const bulkPages: TxCanvassPdfItem[][] = [coverPage];
    let emitted = 0;
    let dist = 1;
    while (emitted < TX_SOS_CANVASS_MIN_COURTS) {
      const items: TxCanvassPdfItem[] = [...rotatedHeader()];
      let rowX = 176.3;
      while (emitted < TX_SOS_CANVASS_MIN_COURTS && rowX < 730) {
        const seat = txDistrictSeatLabel(String(dist));
        dist += 1;
        if (txDistrictId(seat) === null) continue;
        const ordinal = seat.replace(' District Court', '').toUpperCase();
        const tag =
          String.fromCharCode(65 + Math.floor(emitted / 26)) +
          String.fromCharCode(97 + (emitted % 26));
        items.push(
          {
            str: `DISTRICT JUDGE, ${ordinal} JUDICIAL DISTRICT`,
            x: rowX,
            y: 20,
            width: 221,
            rotated: true,
          },
          { str: '19,041,684', x: rowX, y: 472, width: 45, rotated: true },
          { str: '0.10 %', x: rowX, y: 545, width: 30, rotated: true },
          {
            str: `JORDAN SAMPLE${tag.toUpperCase()}`,
            x: rowX + 31,
            y: 20,
            width: 110,
            rotated: true,
          },
          { str: 'REP', x: rowX + 31, y: 202, width: 18, rotated: true },
          { str: '12,345', x: rowX + 31, y: 312.5, width: 28, rotated: true },
          { str: 'Total', x: rowX + 60, y: 173, width: 27, rotated: true },
          { str: '12,345', x: rowX + 60, y: 307, width: 33, rotated: true },
        );
        rowX += 83;
        emitted += 1;
      }
      bulkPages.push(items);
    }
    const bulkWinners = await loadTxSosDistrictCanvass(ctx, {
      readPdf: () => Promise.resolve(bulkPages),
    });
    expect(bulkWinners.size).toBe(TX_SOS_CANVASS_MIN_COURTS);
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
    // Only seat 1 is confirmed via two daily reads; seat 2 has an unreadable entry in today's table.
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
      'County|County Court at Law No. 2|Harris|??? Unreadable|Judge|private|private|1',
    );
    const data = reconcileTexasStatutoryJudges({
      html: partialHtml,
      today: '2027-01-02',
      pending,
    });
    expect(data?.rows).toHaveLength(1);
    expect(data?.seatErrors).toBe(1);
    expect(data?.vacantSeats).toBe(0);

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
      { refs: [{ ...ref, seats: 0 }] },
      { refs: [{ ...ref, district_key: 'county_union:TX:dallas-county' }] },
      { refs: [{ ...ref, template_key: 'probate-court-harris' }] },
      { refs: [ref, ref] },
      { records: new Map([[o.slug, { ...o, placeholder: true }]]) },
    ]) {
      expect(placeDirectoryRows({ ...m, ...input }).holdings).toEqual([]);
    }
  });

  it('gives Position Vacant its own vacant status on statutory courts and drops the stored judge on the second equal daily read', () => {
    const vacantHtml = table(
      lawOne,
      'County|County Court at Law No. 2|Harris|Position Vacant|Judge|private|private|1',
    );
    const previous = [
      makePreviousStatutory('County Court at Law No. 1', 'Harris', 'Jordan Sample', '2028-09-30'),
      makePreviousStatutory('County Court at Law No. 2', 'Harris', 'Morgan Example', '2028-09-30'),
    ];

    // Day 1 (2028-10-01): explicit vacant status (not error), preserves prior row pending Day 2.
    const day1 = reconcileTexasStatutoryJudges({
      html: vacantHtml,
      today: '2028-10-01',
      previous,
    });
    expect(day1?.seatErrors).toBe(0);
    expect(day1?.vacantSeats).toBe(1);
    expect(day1?.rows).toHaveLength(2);
    expect(day1?.nextPending.get('Harris|County Court at Law No. 2')?.vacant).toBe(true);

    // Day 2 (2028-10-02): second equal daily read drops the old statutory judge cleanly.
    const day2 = reconcileTexasStatutoryJudges({
      html: vacantHtml,
      today: '2028-10-02',
      previous: day1?.rows,
      pending: day1?.nextPending,
    });
    expect(day2?.seatErrors).toBe(0);
    expect(day2?.vacantSeats).toBe(1);
    expect(day2?.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['County Court at Law No. 1', 'Jordan Sample'],
    ]);
  });

  it('places county criminal, Brazoria combined, non-contiguous, bare-first, multicounty, and special district courts', () => {
    const statHtml = table(
      'County|County Crim. Court at Law No. 10|Harris|Alex Mercer|Judge|private|555-0101|1',
      'County|County Criminal Court No. 1|Dallas|Casey Brooks|Judge|private|555-0102|2',
      'County|County Crim. Court of Appeals|Dallas|Devon Lane|Judge|private|555-0103|3',
      'County|County Criminal Court No. 1|Tarrant|Jamie Park|Judge|private|555-0104|4',
      'County|County Criminal Court No. 1|Denton|Quinn Ellis|Judge|private|555-0105|5',
      'County|County Criminal Court at Law No. 1|El Paso|Riley Vance|Judge|private|555-0106|6',
      'County|CCL No. 1 & Probate Court|Brazoria|Taylor Cole|Judge|private|555-0107|7',
      'County|County Court at Law No. 10|Hidalgo|Morgan Reed|Judge|private|555-0108|8',
      'County|County Court at Law No. 6|Montgomery|Jordan Hale|Judge|private|555-0109|9',
      'County|County Court at Law|Ector|Avery Shaw|Judge|private|555-0110|10',
      'County|County Court at Law No. 2|Ector|Parker Bell|Judge|private|555-0111|11',
      'County|County Court at Law No. 1|Calhoun|Skyler Gray|Judge|private|555-0112|12',
      'County|1st Multicounty Court at Law|Fisher|Robin Ward|Judge|private|555-0113|13',
      'County|1st Multicounty Court at Law|Mitchell|Robin Ward|Judge|private|555-0114|14',
    );
    const statDay1 = reconcileTexasStatutoryJudges({ html: statHtml, today: '2027-01-01' });
    const statDay2 = reconcileTexasStatutoryJudges({
      html: statHtml,
      today: '2027-01-02',
      pending: statDay1?.nextPending,
    });
    expect(statDay2?.seatErrors).toBe(0);
    expect(statDay2?.rows).toHaveLength(13);

    const distHtml = table(
      'District|48th District Court|Tarrant|Blake Carter|Judge|private|555-0120|20',
      'District|1A District Court|Jasper|Drew Foster|Judge|private|555-0121|21',
      'District|2nd 25th District Court|Guadalupe|Emery Hayes|Judge|private|555-0122|22',
      'District|Criminal District Court No. 2|Dallas|Finley Grant|Judge|private|555-0123|23',
      'District|Criminal District Court No. 2|Tarrant|Harper Stone|Judge|private|555-0124|24',
    );
    const distDay1 = reconcileTexasDistrictJudges({ html: distHtml, today: '2027-01-01' });
    const distDay2 = reconcileTexasDistrictJudges({
      html: distHtml,
      today: '2027-01-02',
      pending: distDay1?.nextPending,
    });
    expect(distDay2?.courtErrors).toBe(0);
    expect(distDay2?.rows).toHaveLength(5);

    const specs: readonly {
      slug: string;
      template: string;
      title: string;
      seats: number;
      district: string;
    }[] = [
      {
        slug: 'tx-harris-crim',
        template: 'county-criminal-court-harris',
        title: 'Harris County Criminal Court at Law Judge',
        seats: 16,
        district: 'county_union:TX:harris-county',
      },
      {
        slug: 'tx-dallas-crim',
        template: 'county-criminal-court-dallas',
        title: 'Dallas County Criminal Court at Law Judge',
        seats: 11,
        district: 'county_union:TX:dallas-county',
      },
      {
        slug: 'tx-dallas-crim-app',
        template: 'county-criminal-court-of-appeals-dallas',
        title: 'Dallas County Criminal Court of Appeals Judge',
        seats: 2,
        district: 'county_union:TX:dallas-county',
      },
      {
        slug: 'tx-tarrant-crim',
        template: 'county-criminal-court-tarrant',
        title: 'Tarrant County Criminal Court at Law Judge',
        seats: 10,
        district: 'county_union:TX:tarrant-county',
      },
      {
        slug: 'tx-denton-ccl',
        template: 'county-court-at-law-denton',
        title: 'Denton County Court at Law Judge',
        seats: 7,
        district: 'county_union:TX:denton-county',
      },
      {
        slug: 'tx-el-paso-ccl',
        template: 'county-court-at-law-el-paso',
        title: 'El Paso County Court at Law Judge',
        seats: 11,
        district: 'county_union:TX:el-paso-county',
      },
      {
        slug: 'tx-brazoria-ccl',
        template: 'county-court-at-law-brazoria',
        title: 'Brazoria County Court at Law Judge',
        seats: 4,
        district: 'county_union:TX:brazoria-county',
      },
      {
        slug: 'tx-hidalgo-ccl',
        template: 'county-court-at-law-hidalgo',
        title: 'Hidalgo County Court at Law Judge',
        seats: 9,
        district: 'county_union:TX:hidalgo-county',
      },
      {
        slug: 'tx-montgomery-ccl',
        template: 'county-court-at-law-montgomery',
        title: 'Montgomery County Court at Law Judge',
        seats: 5,
        district: 'county_union:TX:montgomery-county',
      },
      {
        slug: 'tx-ector-ccl',
        template: 'county-court-at-law-ector',
        title: 'Ector County Court at Law Judge',
        seats: 2,
        district: 'county_union:TX:ector-county',
      },
      {
        slug: 'tx-calhoun-ccl',
        template: 'county-court-at-law-calhoun',
        title: 'Calhoun County Court at Law Judge',
        seats: 1,
        district: 'county_union:TX:calhoun-county',
      },
      {
        slug: 'tx-multi-1',
        template: 'multicounty-court-at-law-judge-1',
        title: 'Judge, 1st Multicounty Court at Law',
        seats: 1,
        district: 'county_union:TX:judicial-district-32',
      },
      {
        slug: 'tx-dist-48',
        template: 'district-judge-48',
        title: 'District Judge, 48th Judicial District',
        seats: 1,
        district: 'county_union:TX:tarrant-county',
      },
      {
        slug: 'tx-dist-1a',
        template: 'district-judge-1-a',
        title: 'District Judge, Judicial District 1-A',
        seats: 1,
        district: 'county_union:TX:judicial-district-1-a',
      },
      {
        slug: 'tx-dist-2nd25',
        template: 'district-judge-second-25',
        title: 'District Judge, Second 25th Judicial District',
        seats: 1,
        district: 'county_union:TX:judicial-district-25',
      },
      {
        slug: 'tx-dist-dallas-crim-2',
        template: 'district-judge-dallas-county-criminal-no-2',
        title: 'District Judge, Dallas County Criminal Judicial District No. 2',
        seats: 1,
        district: 'county_union:TX:dallas-county',
      },
      {
        slug: 'tx-dist-tarrant-crim-2',
        template: 'district-judge-tarrant-county-criminal-no-2',
        title: 'District Judge, Tarrant County Criminal Judicial District No. 2',
        seats: 1,
        district: 'county_union:TX:tarrant-county',
      },
    ];

    const officesList = specs.map((s) =>
      office(s.slug, {
        jurisdiction_key: 'state:TX',
        title: s.title,
        office_type_id: 'trial-judge',
        seats: s.seats,
        district_key: s.district,
      }),
    );
    const refs = specs.map((s) =>
      officeRef(s.slug, {
        jurisdiction_key: 'state:TX',
        office_type_id: 'trial-judge',
        district_key: s.district,
        seats: s.seats,
        template_key: s.template,
      }),
    );
    const extraCounties = [
      'Dallas',
      'Tarrant',
      'Denton',
      'El Paso',
      'Brazoria',
      'Hidalgo',
      'Montgomery',
      'Ector',
      'Calhoun',
      'Fisher',
      'Jasper',
      'Guadalupe',
    ].map((c, idx) => ({
      source_key: `census:tx-${String(idx)}`,
      state: 'TX',
      kind: 'county' as const,
      name: `${c} County`,
      county: `${c} County`,
      census_active: true,
    }));
    const baseModel = model([]);
    const rows = [...(statDay2?.rows ?? []), ...(distDay2?.rows ?? [])]
      .map(directoryHolderOf)
      .filter((r) => r !== null);
    const placed = placeDirectoryRows({
      ...baseModel,
      units: [...baseModel.units, ...extraCounties],
      today: '2027-01-02',
      checkedAt: '2027-01-02T12:00:00.000Z',
      rows,
      offices: officesList.map(bodyOfficeOf),
      refs,
      records: new Map(officesList.map((o) => [o.slug, o])),
    });

    expect(placed.holdings).toHaveLength(18);
    expect(placed.holdings.find((h) => h.officeKey === 'tx-hidalgo-ccl')?.seatLabel).toBe(
      'County Court at Law No. 10',
    );
    expect(placed.holdings.find((h) => h.officeKey === 'tx-montgomery-ccl')?.seatLabel).toBe(
      'County Court at Law No. 6',
    );
    // Bare first court stays bare alongside numbered court.
    expect(
      placed.holdings
        .filter((h) => h.officeKey === 'tx-ector-ccl')
        .map((h) => h.seatLabel)
        .sort(),
    ).toEqual(['County Court at Law', 'County Court at Law No. 2']);
    // Dallas and Tarrant Criminal District Court No. 2 land on distinct offices.
    expect(placed.holdings.find((h) => h.officeKey === 'tx-dist-dallas-crim-2')?.name).toBe(
      'Finley Grant',
    );
    expect(placed.holdings.find((h) => h.officeKey === 'tx-dist-tarrant-crim-2')?.name).toBe(
      'Harper Stone',
    );
  });
});
