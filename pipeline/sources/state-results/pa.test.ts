import { describe, expect, it } from 'vitest';
import { loadSources } from '../../lib/data-files.ts';
import { scriptedRun } from '../dataset.fixtures.ts';
import {
  PA_ELECTION_DATA_URL,
  SOURCE,
  SOURCE_IDS,
  paElectionDate,
  paElections,
  paPrecinctStatsLinks,
  parsePaReturnsPrecincts,
  parsePaText,
} from './pa.ts';
import { ResultsFormatError } from './types.ts';
import type { StoredExport } from './types.ts';

function paRow(overrides: {
  year?: string;
  type?: string;
  county?: string;
  precinct?: string;
  district?: string;
  office?: string;
  party?: string;
  last?: string;
  first?: string;
  middle?: string;
  suffix?: string;
  votes?: string;
  yesVotes?: string;
  noVotes?: string;
  muni?: string;
  question?: string;
  recordType?: string;
}): string {
  const fields = [
    overrides.year ?? '2024',
    overrides.type ?? 'G',
    overrides.county ?? '1',
    overrides.precinct ?? '10',
    '1',
    overrides.district ?? '0',
    '1',
    '1',
    overrides.office ?? 'USS',
    overrides.party ?? 'DEM',
    '2024C0001',
    overrides.last ?? 'ALPHA',
    overrides.first ?? 'PAT',
    overrides.middle ?? 'Q',
    overrides.suffix ?? '',
    overrides.votes ?? '120',
    overrides.yesVotes ?? '0',
    overrides.noVotes ?? '0',
    '13',
    '33',
    '193',
    '6',
    overrides.muni ?? 'TEST BOROUGH',
    '',
    '',
    '',
    '',
    '0',
    '5',
    '001',
    '0010',
    overrides.question ?? '',
    overrides.recordType ?? '',
    '0',
    '13',
    '33',
    '193',
  ];
  return fields
    .map((v, i) =>
      i === 0 ||
      i === 1 ||
      i === 8 ||
      i === 9 ||
      i === 11 ||
      i === 12 ||
      i === 13 ||
      i === 14 ||
      i === 22 ||
      i === 31 ||
      i === 32
        ? `"${v}"`
        : v,
    )
    .join(',');
}

describe('pa-dos-results', () => {
  it('follows the register as a live export source on www.pa.gov', async () => {
    expect(SOURCE_IDS).toEqual([SOURCE.id]);
    const entry = (await loadSources()).find((e) => e.id === SOURCE.id);
    expect(entry).toMatchObject({ state: 'PA', results_host: true, election_night_reads: false });
    expect(SOURCE).toMatchObject({
      id: 'pa-dos-results',
      state: 'PA',
      status: 'export',
      resolver: 'inventory',
      certifiedLabel: null,
      parserVersion: 2,
    });
  });

  it('computes Pennsylvania primary, general, and municipal dates', () => {
    expect(paElectionDate(2018, 'primary')).toBe('2018-05-15');
    expect(paElectionDate(2020, 'primary')).toBe('2020-06-02');
    expect(paElectionDate(2024, 'primary')).toBe('2024-04-23');
    expect(paElectionDate(2026, 'primary')).toBe('2026-05-19');
    expect(paElectionDate(2024, 'general')).toBe('2024-11-05');
    expect(paElectionDate(2025, 'municipal')).toBe('2025-11-04');
  });

  it('extracts bulk precinct returns links and skips readmes and pre-2018 archives', () => {
    const html = [
      '<a href="/content/dam/copapwp-pagov/en/dos/resources/voting-and-elections/bulk-data/2026-general-primary/er/electionreturns_2026_primary_readmefile.txt">Readme</a>',
      '<a href="/content/dam/copapwp-pagov/en/dos/resources/voting-and-elections/bulk-data/2026-general-primary/er/electionreturns_2026_primary_precinctreturns.txt">2026 Primary</a>',
      '<a href="/content/dam/copapwp-pagov/en/dos/resources/voting-and-elections/bulk-data/2025-municipal-primary/er/ElectionReturns_2025_Municipal_Primary_PrecinctReturns_Final.csv?v=2">2025 Municipal Primary</a>',
      '<a href="/content/dam/copapwp-pagov/en/dos/resources/voting-and-elections/bulk-data/2025-municipal-election/er/electionreturns_2025_municipal-precinct-returns.txt">2025 Municipal</a>',
      '<a href="/content/dam/copapwp-pagov/en/dos/resources/voting-and-elections/bulk-data/2024-general-election/er/erstat_2024_g_readme.txt">2024 Readme</a>',
      '<a href="/content/dam/copapwp-pagov/en/dos/resources/voting-and-elections/bulk-data/2024-general-election/er/erstat_2024_g_268768_20250129.txt">2024 General</a>',
      '<a href="/content/dam/copapwp-pagov/en/dos/resources/voting-and-elections/bulk-data/ElectionReturns_2016_General_PrecinctReturns.txt">2016 General</a>',
    ].join('\n');
    expect(paElections(html)).toEqual([
      {
        date: '2024-11-05',
        kind: 'general',
        url: 'https://www.pa.gov/content/dam/copapwp-pagov/en/dos/resources/voting-and-elections/bulk-data/2024-general-election/er/erstat_2024_g_268768_20250129.txt',
      },
      {
        date: '2025-05-20',
        kind: 'primary',
        url: 'https://www.pa.gov/content/dam/copapwp-pagov/en/dos/resources/voting-and-elections/bulk-data/2025-municipal-primary/er/ElectionReturns_2025_Municipal_Primary_PrecinctReturns_Final.csv?v=2',
      },
      {
        date: '2025-11-04',
        kind: 'municipal',
        url: 'https://www.pa.gov/content/dam/copapwp-pagov/en/dos/resources/voting-and-elections/bulk-data/2025-municipal-election/er/electionreturns_2025_municipal-precinct-returns.txt',
      },
      {
        date: '2026-05-19',
        kind: 'primary',
        url: 'https://www.pa.gov/content/dam/copapwp-pagov/en/dos/resources/voting-and-elections/bulk-data/2026-general-primary/er/electionreturns_2026_primary_precinctreturns.txt',
      },
    ]);
  });

  it('sums general and judicial contests across precincts and excludes retention rows', () => {
    const csv = [
      paRow({
        county: '1',
        office: 'USS',
        party: 'DEM',
        first: 'JORDAN',
        middle: 'A',
        last: 'RIVERA',
        votes: '100',
      }),
      paRow({
        county: '2',
        office: 'USS',
        party: 'DEM',
        first: 'JORDAN',
        middle: 'A',
        last: 'RIVERA',
        votes: '250',
      }),
      paRow({
        county: '1',
        office: 'USS',
        party: 'REP',
        first: 'TAYLOR',
        middle: '',
        last: 'MORGAN',
        suffix: 'JR',
        votes: '180',
      }),
      paRow({
        county: '14',
        office: 'CPJ',
        district: '49',
        party: 'DEM',
        first: 'SAM',
        middle: '',
        last: 'ELLIS',
        votes: '420',
      }),
      paRow({
        county: '1',
        office: 'SPM',
        party: '',
        first: 'CASEY',
        middle: '',
        last: 'HOLT',
        votes: '0',
        yesVotes: '80',
        noVotes: '40',
        recordType: 'RET',
      }),
      paRow({
        county: '2',
        office: 'SPM',
        party: '',
        first: 'CASEY',
        middle: '',
        last: 'HOLT',
        votes: '0',
        yesVotes: '0',
        noVotes: '0',
        recordType: '',
      }),
    ].join('\n');

    const tallies = parsePaText(csv, '2024-11-05');
    expect(tallies).toEqual([
      {
        contestName: 'Judge of the Court of Common Pleas',
        jurisdictionText: 'Centre',
        districtText: '49',
        partyText: null,
        electionLabel: 'General Election',
        magnitude: null,
        candidates: [{ name: 'SAM ELLIS', partyText: 'Democratic', votes: 420, writeIn: false }],
        writeInTotal: 0,
      },
      {
        contestName: 'United States Senator',
        jurisdictionText: null,
        districtText: null,
        partyText: null,
        electionLabel: 'General Election',
        magnitude: null,
        candidates: [
          { name: 'JORDAN A RIVERA', partyText: 'Democratic', votes: 350, writeIn: false },
          { name: 'TAYLOR MORGAN JR', partyText: 'Republican', votes: 180, writeIn: false },
        ],
        writeInTotal: 0,
      },
    ]);
  });

  it('splits primary contests by party and tolerates decimal numeric formatting and extra commas in municipality', () => {
    const rowWithComma = paRow({
      year: '2024.0',
      type: 'P',
      county: '36.0',
      district: '13.0',
      office: 'STS',
      party: 'DEM',
      first: 'ALEX',
      middle: '',
      last: 'STONE',
      votes: '75.0',
      muni: 'MANOR',
    }).replace('"MANOR"', 'MANOR X MANOR,NEW');
    const repRow = paRow({
      year: '2024.0',
      type: 'P',
      county: '36.0',
      district: '13.0',
      office: 'STS',
      party: 'REP',
      first: 'BLAKE',
      middle: '',
      last: 'CROSS',
      votes: '90.0',
    });

    const tallies = parsePaText(`${rowWithComma}\n${repRow}\n`, '2024-04-23');
    expect(tallies).toHaveLength(2);
    expect(tallies[0]).toMatchObject({
      contestName: 'Senator in the General Assembly',
      districtText: '13',
      partyText: 'Democratic',
      jurisdictionText: 'Lancaster',
      candidates: [{ name: 'ALEX STONE', partyText: 'Democratic', votes: 75, writeIn: false }],
    });
    expect(tallies[1]).toMatchObject({
      contestName: 'Senator in the General Assembly',
      districtText: '13',
      partyText: 'Republican',
      jurisdictionText: 'Lancaster',
      candidates: [{ name: 'BLAKE CROSS', partyText: 'Republican', votes: 90, writeIn: false }],
    });
  });

  it('lists dates, downloads exports, and verifies certified bulk URLs', async () => {
    const dataUrl =
      'https://www.pa.gov/content/dam/copapwp-pagov/en/dos/resources/voting-and-elections/bulk-data/2024-general-election/er/erstat_2024_g_268768_20250129.txt';
    const html = `<a href="${dataUrl.replace('https://www.pa.gov', '')}">2024 General</a>`;
    const body = new TextEncoder().encode(
      `${paRow({ office: 'GOV', first: 'JORDAN', last: 'BELL', votes: '50' })}\n`,
    );
    const { ctx, fetcher } = scriptedRun((url) => {
      if (url === PA_ELECTION_DATA_URL)
        return { kind: 'body', contentType: 'text/html', body: html };
      if (url === dataUrl) return { kind: 'body', contentType: 'text/plain', body };
      return undefined;
    });

    expect(await SOURCE.listDates(ctx)).toEqual(['2024-11-05']);
    const stored = await SOURCE.fetchDate(ctx, '2024-11-05', null);
    expect(stored).toMatchObject({ date: '2024-11-05', url: dataUrl });
    expect(fetcher.requests.map((r) => [r.mode, r.url])).toEqual([
      ['fetch', PA_ELECTION_DATA_URL],
      ['download', dataUrl],
    ]);

    const certified = await SOURCE.certifiedStored?.(stored as StoredExport, body);
    expect(certified).toBe(true);
    const unofficial = await SOURCE.certifiedStored?.(
      { ...(stored as StoredExport), url: 'https://example.test/unofficial.txt' },
      body,
    );
    expect(unofficial).toBe(false);
  });

  it('rejects unknown headers and empty exports with ResultsFormatError', async () => {
    const raw = new TextEncoder().encode('Office,Candidate,Votes\nMayor,A,1\n');
    await expect(SOURCE.parse(raw, '2024-11-05')).rejects.toThrow(ResultsFormatError);
    await expect(SOURCE.parse(new Uint8Array(), '2024-11-05')).rejects.toThrow(ResultsFormatError);
  });

  it('extracts allowed bulk-data precinct statistics links and collapses split precinct returns', () => {
    const html = [
      '<a href="/content/dam/copapwp-pagov/en/dos/resources/voting-and-elections/bulk-data/2026-general-primary/vr/voterregistration_2026_primary_readme.txt">Readme</a>',
      '<a href="/content/dam/copapwp-pagov/en/dos/resources/voting-and-elections/bulk-data/2026-general-primary/vr/voterregistration_2026_primary.txt">2026 Primary VR</a>',
      '<a href="/content/dam/copapwp-pagov/en/dos/resources/voting-and-elections/bulk-data/2025-municipal-election/vr/voterregistration_2025_municipal.txt">2025 Municipal VR</a>',
      '<a href="/content/dam/copapwp-pagov/en/dos/resources/voting-and-elections/voting-and-election-statistics/voter-registration-statistics/vrstat2026_g-9098-_20261110.txt">Disallowed stats path</a>',
    ].join('\n');
    expect(paPrecinctStatsLinks(html)).toEqual([
      {
        date: '2025-11-04',
        kind: 'municipal',
        url: 'https://www.pa.gov/content/dam/copapwp-pagov/en/dos/resources/voting-and-elections/bulk-data/2025-municipal-election/vr/voterregistration_2025_municipal.txt',
      },
      {
        date: '2026-05-19',
        kind: 'primary',
        url: 'https://www.pa.gov/content/dam/copapwp-pagov/en/dos/resources/voting-and-elections/bulk-data/2026-general-primary/vr/voterregistration_2026_primary.txt',
      },
    ]);

    const returnsCsv = [
      paRow({ county: '1', precinct: '415', muni: 'JACKSON P 1 (USC 10)', votes: '40' }),
      paRow({ county: '1', precinct: '420', muni: 'JACKSON P 1 (USC 11)', votes: '35' }),
    ].join('\n');
    const precincts = parsePaReturnsPrecincts(returnsCsv);
    expect(precincts).toHaveLength(1);
    expect(precincts[0]).toMatchObject({
      districtKey: 'precinct:PA:42001:000010',
      countyGeoid: '42001',
      name: 'JACKSON P 1',
      splitCount: 2,
    });
  });
});
