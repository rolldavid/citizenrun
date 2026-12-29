import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import { matchCanonicalRowOfficer } from '../../stages/local/directory-match.ts';
import {
  AZ_OPENELECTIONS_HEAD_URL,
  AZ_PRECINCT_OFFICERS,
  AZ_SEVEN_PRECINCT_COUNTIES,
  SOURCE_IDS,
  azPrecinctOfficerRows,
  mergeAzPrecinctOfficerWinners,
  normalizeAzPrecinctLabel,
  normalizeAzResultName,
  parseAzContestedBoardCsv,
  parseAzPrecinctOfficersCsv,
  readAzPrecinctOfficers,
} from './az-precinct-officers.ts';
import { containsPii } from './unopposed-winners.ts';

const FAKE_SHA = '79577bae01646061720f401e39e03980643b082d';

function makeMockCtx(pages: ReadonlyMap<string, string>): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  let seq = 0;
  return {
    now: new Date('2026-12-27T08:00:00Z'),
    today: '2026-12-27',
    bucket: {
      getJson: () => Promise.resolve(null),
      putJson: () => Promise.resolve(),
      getBytes: (key: string) => Promise.resolve(bytesByKey.get(key) ?? null),
    },
    log: { info: () => {}, warn: () => {}, error: () => {} },
    fetcher: {
      fetch: (req: { readonly url: string }) => {
        const hit = pages.get(req.url);
        if (hit === undefined) {
          return Promise.resolve({ kind: 'http_error', status: 404, url: req.url });
        }
        const key = `k-${String(++seq)}`;
        bytesByKey.set(key, new TextEncoder().encode(hit));
        return Promise.resolve({
          kind: 'ok',
          finalUrl: req.url,
          contentType: 'text/plain',
          cacheKey: key,
        });
      },
    },
  } as unknown as RunContext;
}

describe('az-precinct-officers', () => {
  it('registers SOURCE_IDS and lists all seven Arizona counties', () => {
    expect(SOURCE_IDS).toEqual(['az-precinct-officers']);
    expect(AZ_PRECINCT_OFFICERS.key).toBe('az-precinct-officers');
    expect(AZ_SEVEN_PRECINCT_COUNTIES.map((c) => c.county)).toEqual([
      'Apache',
      'Graham',
      'Pima',
      'Pinal',
      'Santa Cruz',
      'Yavapai',
      'Yuma',
    ]);
  });

  it('normalizes LAST, FIRST and ALL-CAPS candidate names and rejects write-ins', () => {
    expect(normalizeAzResultName('FORMAN, ROBERT J.')).toBe('Robert J. Forman');
    expect(normalizeAzResultName('John CAMMARANO')).toBe('John Cammarano');
    expect(normalizeAzResultName('Thomas SCHENEK JR.')).toBe('Thomas Schenek Jr.');
    expect(normalizeAzResultName('Tracy ETHRIDGE-NIELSEN')).toBe('Tracy Ethridge-Nielsen');
    expect(normalizeAzResultName('Write-In')).toBeNull();
    expect(normalizeAzResultName('Write in')).toBeNull();
    expect(normalizeAzResultName('Overvotes')).toBeNull();
    expect(normalizeAzResultName('Jane Doe (Write-In)')).toBeNull();
  });

  it('normalizes overlapping 2024 and 2026 precinct labels identically and preserves countywide blanks', () => {
    expect(normalizeAzPrecinctLabel('Justice of the Peace Precinct 6', '')).toEqual({
      key: 'precinct-6',
      label: 'Precinct 6',
    });
    expect(normalizeAzPrecinctLabel('Justice of the Peace', 'Justice Prec. 6')).toEqual({
      key: 'precinct-6',
      label: 'Precinct 6',
    });
    expect(normalizeAzPrecinctLabel('Justice of the Peace', '4')).toEqual({
      key: 'precinct-4',
      label: 'Precinct 4',
    });
    expect(normalizeAzPrecinctLabel('Justice of the Peace', 'PCT 4')).toEqual({
      key: 'precinct-4',
      label: 'Precinct 4',
    });
    expect(normalizeAzPrecinctLabel('CONSTABLE: BAGDAD/YARNELL', '')).toEqual({
      key: 'bagdad-yarnell',
      label: 'Bagdad/Yarnell Precinct',
    });
    expect(normalizeAzPrecinctLabel('Constable', 'Bagdad/Yarnell')).toEqual({
      key: 'bagdad-yarnell',
      label: 'Bagdad/Yarnell Precinct',
    });
    expect(normalizeAzPrecinctLabel('Justice of the Peace', '')).toEqual({
      key: 'countywide',
      label: null,
    });
  });

  it('sums precincts, lets 2026 beat 2024 on overlaps, sets 2027-01-01 / 2028 / 2030 terms, and rejects write-ins', () => {
    const pima2024 = [
      'county,precinct,office,district,party,candidate,votes',
      'Pima,001,Justice of the Peace Precinct 6,,,"BALL, ALEXANDER",20000',
      'Pima,002,Justice of the Peace Precinct 6,,,"BALL, ALEXANDER",19806',
      'Pima,001,Justice of the Peace Precinct 6,,,Write-In,150',
      'Pima,001,Justice of the Peace Precinct 10,,,"FORMAN, ROBERT J.",58003',
      'Pima,001,Constable Precinct 10,,REP,John CAMMARANO,57820',
    ].join('\n');

    const pima2026 = [
      'county,precinct,office,district,party,candidate,early_voting,election_day',
      'Pima,001,Justice of the Peace,Justice Prec. 6,DEM,Morgan Miholich,20000,13101',
      'Pima,001,Justice of the Peace,Justice Prec. 6,,Write-In,50,10',
      'Pima,001,Constable,Justice Prec. 3,DEM,Letitia Martin,1000,851',
      'Pima,001,Constable,Justice Prec. 3,REP,Opponent Name,500,200',
    ].join('\n');

    const santaCruz2024 = [
      'county,precinct,office,district,party,candidate,votes',
      'Santa Cruz,01,Justice of the Peace,,DEM,Adriana OLAIZ,11986',
    ].join('\n');

    const santaCruz2026 = [
      'county,precinct,office,district,party,candidate,votes',
      'Santa Cruz,01,Justice of the Peace,,DEM,Miguel A. López,11617',
      'Santa Cruz,01,Constable,,DEM,Joel Hathaway,11151',
    ].join('\n');

    const r1 = parseAzPrecinctOfficersCsv(pima2024, {
      county: 'Pima',
      electionDate: '2024-11-05',
      sourceUrl:
        'https://raw.githubusercontent.com/openelections/openelections-data-az/pima2024.csv',
    });
    const r2 = parseAzPrecinctOfficersCsv(pima2026, {
      county: 'Pima',
      electionDate: '2026-11-03',
      sourceUrl:
        'https://raw.githubusercontent.com/openelections/openelections-data-az/pima2026.csv',
    });
    const r3 = parseAzPrecinctOfficersCsv(santaCruz2024, {
      county: 'Santa Cruz',
      electionDate: '2024-11-05',
      sourceUrl: 'https://raw.githubusercontent.com/openelections/openelections-data-az/sc2024.csv',
    });
    const r4 = parseAzPrecinctOfficersCsv(santaCruz2026, {
      county: 'Santa Cruz',
      electionDate: '2026-11-03',
      sourceUrl: 'https://raw.githubusercontent.com/openelections/openelections-data-az/sc2026.csv',
    });

    const merged = mergeAzPrecinctOfficerWinners([r1.winners, r2.winners, r3.winners, r4.winners]);
    const rows = azPrecinctOfficerRows(merged, '2026-12-27');

    // Pima Precinct 6 superseded by 2026 Morgan Miholich (2027-01-01 to 2030-12-31)
    const pima6 = rows.find((r) => r.unit.name === 'Pima County' && r.seat === 'Precinct 6');
    expect(pima6).toMatchObject({
      officeTitle: 'Justice of the Peace',
      seat: 'Precinct 6',
      holder: { full: 'Morgan Miholich' },
      termStart: '2027-01-01',
      termEnd: '2030-12-31',
      termYears: 4,
    });

    // Pima Precinct 10 from 2024 remains (2025-01-01 to 2028-12-31)
    const pima10 = rows.find(
      (r) =>
        r.unit.name === 'Pima County' &&
        r.officeTitle === 'Justice of the Peace' &&
        r.seat === 'Precinct 10',
    );
    expect(pima10).toMatchObject({
      holder: { full: 'Robert J. Forman' },
      termStart: '2025-01-01',
      termEnd: '2028-12-31',
    });

    // Santa Cruz countywide Justice of the Peace superseded by 2026 Miguel A. López (seat: null)
    const scJp = rows.find(
      (r) => r.unit.name === 'Santa Cruz County' && r.officeTitle === 'Justice of the Peace',
    );
    expect(scJp).toMatchObject({
      seat: null,
      holder: { full: 'Miguel A. López' },
      termStart: '2027-01-01',
      termEnd: '2030-12-31',
    });

    // Verify Pima JPs and Constables place cleanly onto county placeholder offices with precinct seats.
    const pimaOffices = [
      {
        slug: 'az-justice-of-the-peace-pima-county',
        jurisdictionKey: 'census:040190',
        officeTypeId: 'justice-of-the-peace',
        seats: 1,
        label: null,
      },
      {
        slug: 'az-constable-pima-county',
        jurisdictionKey: 'census:040190',
        officeTypeId: 'county-row-other',
        seats: 1,
        label: null,
      },
    ] as const;
    const pimaRecords = new Map([
      [
        'az-justice-of-the-peace-pima-county',
        {
          title: 'Justice of the Peace, Pima County',
          placeholder: true,
          seat_count_known: false,
        },
      ],
      [
        'az-constable-pima-county',
        {
          title: 'Constable, Pima County',
          placeholder: true,
          seat_count_known: false,
        },
      ],
    ]);
    for (const row of rows.filter((r) => r.unit.name === 'Pima County')) {
      const placed = matchCanonicalRowOfficer({
        officeTitle: row.officeTitle,
        seat: row.seat,
        unitName: row.unit.name,
        unitOffices: pimaOffices,
        records: pimaRecords,
      });
      expect(placed).toEqual({
        slug:
          row.officeTitle === 'Constable'
            ? 'az-constable-pima-county'
            : 'az-justice-of-the-peace-pima-county',
        seat: row.seat,
      });
    }

    for (const r of rows) {
      expect(r.holder?.full).not.toMatch(/write[\s-]*in/iu);
      expect(containsPii(r.quote)).toBe(false);
    }
  });

  it('fetches via pinned HEAD commit SHA and preserves zero PII', async () => {
    const rawUrl = `https://raw.githubusercontent.com/openelections/openelections-data-az/${FAKE_SHA}/2026/counties/20261103__az__general__graham__precinct.csv`;
    const pages = new Map<string, string>([
      [AZ_OPENELECTIONS_HEAD_URL, JSON.stringify({ sha: FAKE_SHA })],
      [
        rawUrl,
        [
          'county,precinct,office,district,party,candidate,votes',
          'Graham,01,Justice of the Peace,,REP,Stephanie Newton,8729',
          'Graham,01,Justice of the Peace,,,Write-In,12',
        ].join('\n'),
      ],
    ]);

    const ctx = makeMockCtx(pages);
    const read = await readAzPrecinctOfficers(ctx, {
      targets: [
        {
          county: 'Graham',
          slug: 'graham',
          electionDate: '2026-11-03',
          filePath: '2026/counties/20261103__az__general__graham__precinct.csv',
        },
      ],
    });

    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toHaveLength(1);
    expect(read.rows[0]).toMatchObject({
      unit: { state: 'AZ', name: 'Graham County', kind: 'county' },
      officeTitle: 'Justice of the Peace',
      seat: null,
      holder: { full: 'Stephanie Newton' },
      party: 'REP',
      termStart: '2027-01-01',
      termEnd: '2030-12-31',
    });
  });

  it('enforces explicit seat magnitude for contested AZ boards and never guesses from candidate count', () => {
    const csv = [
      'county,precinct,office,district,party,candidate,votes',
      'Yavapai,01,Board Member,Sedona Fire District,,Alice Carter,5000',
      'Yavapai,01,Board Member,Sedona Fire District,,Bob Rivera,4200',
      'Yavapai,01,Board Member,Sedona Fire District,,Carol Young,3100',
      'Yavapai,01,Board Member,Sedona Fire District,,Write-In,40',
      'Yavapai,01,Board Member,Kirkland E.S.D. #23,,Dan Evans,500',
      'Yavapai,01,Board Member,Kirkland E.S.D. #23,,Eva Brooks,400',
    ].join('\n');

    const res = parseAzContestedBoardCsv(csv, {
      county: 'Yavapai',
      electionDate: '2026-11-03',
      sourceUrl:
        'https://raw.githubusercontent.com/openelections/openelections-data-az/yav2026.csv',
      seatCountsByContest: { 'Sedona Fire District': 2 },
    });

    expect(res.winners.map((w) => [w.contestName, w.candidateName, w.seats])).toEqual([
      ['Board Member / Sedona Fire District', 'Alice Carter', 2],
      ['Board Member / Sedona Fire District', 'Bob Rivera', 2],
    ]);
    // Kirkland ESD #23 has no authoritative seat count supplied -> skipped, NEVER guessed!
    expect(res.skippedUnknownMagnitude).toEqual(['Board Member / Kirkland E.S.D. #23']);
    expect(res.droppedWriteIns).toBe(1);
  });
});
