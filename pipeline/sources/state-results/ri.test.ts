import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scriptedRun } from '../dataset.fixtures.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import { tallyToResult } from './aggregate.ts';
import {
  RI_CERTIFIED_LABEL,
  RI_INDEX_URL,
  RI_JURISDICTION_URL,
  SOURCE,
  SOURCE_IDS,
  classifyRiEnhancedElection,
  detectRiJurisdictionChanges,
  normalizeRiContestTitle,
  parseRiEnhancedData,
  parseRiJurisdiction,
  parseRiText,
  riElectionDataUrl,
  riElectionDate,
  riElectionPageUrl,
  riElectionPaths,
  riInterveningSpecialMunicipalities,
  riLongZip,
  riResults,
  selectRiEnhancedElection,
} from './ri.ts';
import { carriesCertifiedLabel, certifiedPageSeen } from './store.ts';
import { decodeText, withZip } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally } from './types.ts';

const DIR = join(import.meta.dirname, '../__fixtures__/state-results-3/ri');
const GENERAL = '2024-11-05';
const PRIMARY = '2018-09-12';

async function sample(file: string): Promise<{ bytes: Uint8Array; url: string }> {
  const { bytes, meta } = await readSavedSample(join(DIR, file));
  return { bytes, url: meta.url };
}

function find(list: readonly ContestTally[], name: string): ContestTally {
  const found = list.find((t) => t.contestName === name);
  if (found === undefined) throw new Error(`no contest ${name}`);
  return found;
}

function votes(t: ContestTally): [string, string | null, number][] {
  return t.candidates.map((c) => [c.name, c.partyText, c.votes]);
}

/** The long results file of a saved zip, as text. */
async function longText(file: string, entry: string): Promise<string> {
  const { bytes } = await sample(file);
  return withZip('ri-boe-results', bytes, async (zip) =>
    new TextDecoder('latin1').decode(await zip.read(entry)),
  );
}

describe('ri-boe-results parse', () => {
  it('reads a general: state and town contests summed over their precincts', async () => {
    const { bytes } = await sample('rigen2024l.zip');
    const list = await riResults.parse(bytes, GENERAL);
    // Hand-checked against the file: four candidate contests; the referendum's lines are left
    // out, and so is the older results file in the zip's folder.
    expect(list.map((t) => [t.contestName, t.districtText, t.jurisdictionText])).toEqual([
      ['Moderator TOWN OF BARRINGTON', 'Town of Barrington', 'Barrington'],
      ['Non-Partisan City Council Central Falls Ward 1', 'Central Falls Ward 1', 'Central Falls'],
      ['Senator in General Assembly District 7', 'District 7', null],
      ['Town Council TOWN OF BARRINGTON', 'Town of Barrington', 'Barrington'],
    ]);
    // Three seats; the party code before each name is the line's party, not the name's.
    const council = find(list, 'Town Council TOWN OF BARRINGTON');
    expect(council).toMatchObject({
      partyText: null,
      electionLabel: 'General Election',
      magnitude: 3,
      writeInTotal: 78,
    });
    expect(votes(council)).toEqual([
      ['Brian D. Hughes', 'Ind', 4439],
      ['Bryan D. Hoffman', 'Ind', 3792],
      ['Derick E. Daley', 'Ind', 3186],
      ['Jordan M. Jancosek', 'DEM', 4447],
      ["Kerry G. O'Neill", 'DEM', 4650],
      ['Liana M. Cassar', 'DEM', 5031],
    ]);
    // A non-partisan seat: its candidate's party code is NON.
    expect(votes(find(list, 'Non-Partisan City Council Central Falls Ward 1'))).toEqual([
      ['Alberto Rivas Lugo', null, 593],
    ]);
    // A district of two towns (Johnston and Providence) has no one jurisdiction.
    const senate = find(list, 'Senator in General Assembly District 7');
    expect(senate).toMatchObject({ magnitude: 1, writeInTotal: 264 });
    expect(votes(senate)).toEqual([['Frank A. Ciccone', 'DEM', 5340]]);
  });

  it('reads a primary: each contest’s party is its lines’ party, the incumbent’s mark dropped', async () => {
    const { bytes } = await sample('ripri2018l.zip');
    const list = await riResults.parse(bytes, PRIMARY);
    expect(list.map((t) => [t.contestName, t.jurisdictionText, t.partyText])).toEqual([
      ['Council Ward 8 Warwick', 'Warwick', 'DEM'],
      ['Mayor City of Warwick', 'Warwick', 'DEM'],
      // The title says Warwick; the precincts are West Warwick's.
      ['Town Council Ward 2 Warwick', 'West Warwick', 'DEM'],
    ]);
    const mayor = find(list, 'Mayor City of Warwick');
    expect(mayor).toMatchObject({
      districtText: null,
      electionLabel: 'Statewide Primary',
      magnitude: 1,
      writeInTotal: 0,
    });
    // `Joseph J. Solomon*` is the incumbent.
    expect(votes(mayor)).toEqual([
      ['Gerald Carbone', 'DEM', 1579],
      ['Joseph J. Solomon', 'DEM', 6776],
      ['Richard C. Corrente', 'DEM', 1835],
      ['Vincent M. Ferla', 'DEM', 207],
    ]);
  });

  it('a special primary’s party is the code before its title', async () => {
    const text = await longText('ripri2018l.zip', 'ripri2018l.asc');
    // zz: the saved primary's mayoral lines retitled as a special election's party contest.
    const retitled = text
      .split('\r\n')
      .filter((line) => line.startsWith('0442'))
      .map(
        (line) =>
          `${line.slice(0, 111)}${'DEM Mayor City of Warwick'.padEnd(56)}${line.slice(167)}`,
      )
      .join('\r\n');
    const [mayor] = parseRiText(retitled, 'rispecial2023l.txt');
    expect(mayor).toMatchObject({
      contestName: 'Mayor City of Warwick',
      partyText: 'DEM',
      electionLabel: 'Special Election',
    });
    // Without the code, a special election's contest has no party.
    const [plain] = parseRiText(
      text
        .split('\r\n')
        .filter((line) => line.startsWith('0442'))
        .join('\r\n'),
      'rispecial2023l.txt',
    );
    expect(plain?.partyText).toBeNull();
  });

  it('a line of another layout, an unknown file name or a zip without the file fails', async () => {
    const text = await longText('ripri2018l.zip', 'ripri2018l.asc');
    expect(() => parseRiText(`${text}short line\r\n`, 'ripri2018l.asc')).toThrow(
      ResultsFormatError,
    );
    expect(() => parseRiText(text, 'results.txt')).toThrow(ResultsFormatError);
    const { bytes } = await sample('index.html');
    await expect(riResults.parse(bytes, PRIMARY)).rejects.toThrow(ResultsFormatError);
  });
});

describe('ri-boe-results index and downloads', () => {
  it('is the registered shape', () => {
    expect(SOURCE_IDS).toEqual(['ri-boe-results']);
    expect(SOURCE).toMatchObject({
      id: 'ri-boe-results',
      state: 'RI',
      status: 'export',
      resolver: 'inventory',
      certifiedLabel: RI_CERTIFIED_LABEL,
      parserVersion: 4,
    });
  });

  it('reads the index, the summaries’ dates and the data pages’ long files', async () => {
    const paths = riElectionPaths(decodeText((await sample('index.html')).bytes));
    expect(paths).toContain('2024/presidential_preference_primary');
    expect(paths).toContain('2023/special_election');
    expect(paths).toContain('2008/general_election');
    expect(paths).toHaveLength(26);
    expect(
      riElectionDate(decodeText((await sample('statewide-2024-general_election.json')).bytes)),
    ).toBe(GENERAL);
    expect(
      riElectionDate(decodeText((await sample('statewide-2018-statewide_primary.json')).bytes)),
    ).toBe(PRIMARY);
    expect(
      riElectionDate(decodeText((await sample('statewide-2023-special_election.json')).bytes)),
    ).toBe('2023-09-05');
    expect(() => riElectionDate('{}')).toThrow(ResultsFormatError);
    expect(riLongZip(decodeText((await sample('data-2024-general_election.html')).bytes))).toBe(
      'rigen2024l.zip',
    );
    expect(riLongZip('<a href="files/rispec2023l.zip">Special</a>')).toBe('files/rispec2023l.zip');
    expect(riLongZip('<a href="RIPPP2024L.ZIP">PPP</a>')).toBe('RIPPP2024L.ZIP');
    expect(riLongZip('<html></html>')).toBeNull();
    expect(riElectionDate(JSON.stringify({ election_date: '2024-09-10' }))).toBe('2024-09-10');
  });

  it('lists the dates from 2018 on and downloads a date’s long file', async () => {
    const index = await sample('index.html');
    const general = await sample('statewide-2024-general_election.json');
    const primary = await sample('statewide-2018-statewide_primary.json');
    const special = await sample('statewide-2023-special_election.json');
    const data = await sample('data-2024-general_election.html');
    const zip = await sample('rigen2024l.zip');
    const summaries = new Map([
      [general.url, general.bytes],
      [primary.url, primary.bytes],
      [special.url, special.bytes],
    ]);
    const { ctx, fetcher } = scriptedRun((url) => {
      if (url === RI_INDEX_URL)
        return { kind: 'body', contentType: 'text/html', body: index.bytes };
      const summary = summaries.get(url);
      if (summary !== undefined)
        return { kind: 'body', contentType: 'application/json', body: summary };
      if (url === data.url) return { kind: 'body', contentType: 'text/html', body: data.bytes };
      if (url === zip.url) return { kind: 'body', contentType: 'application/zip', body: zip.bytes };
      // zz: the other elections' summaries are not saved; a missing summary leaves its election out.
      return undefined;
    });
    expect(await riResults.listDates(ctx)).toEqual([PRIMARY, '2023-09-05', GENERAL]);
    expect(await riResults.fetchDate(ctx, GENERAL, null)).toMatchObject({
      date: GENERAL,
      url: zip.url,
    });
    expect(await riResults.fetchDate(ctx, '2024-11-06', null)).toBeNull();
    const requests = fetcher.requests.map((r) => [r.mode, r.url]);
    // The index once, a summary per election from 2018 on, then the data page and the zip.
    expect(requests[0]).toEqual(['fetch', RI_INDEX_URL]);
    expect(requests.filter(([, url]) => url?.endsWith('statewide.json'))).toHaveLength(13);
    expect(requests.slice(-2)).toEqual([
      ['fetch', data.url],
      ['download', zip.url],
    ]);
  });

  it('accepts 262-character trimmed lines, N flags, and special-election file names', () => {
    const pad = (s: string, n: number) => s.padEnd(n, ' ').slice(0, n);
    // Construct a 262-character line (trimmed trailing space, flag omitted) with synthetic candidate.
    // 1-4 contest, 5-7 cand, 8-11 prec, 12-17 votes, 18-101 counts, 102-104 party, 105-107 dtype,
    // 108-111 dcode, 112-167 contest title (56), 168-205 cand name (38), 206-235 prec name (30),
    // 236-260 dist name (25), 261-262 votes allowed (2).
    const line262 =
      '0001' +
      '001' +
      '0101' +
      '000100' +
      '0'.repeat(84) +
      'DEM' +
      'SEN' +
      '0001' +
      pad('Senator in General Assembly District 1', 56) +
      pad('Synthetic Candidate', 38) +
      pad('Barrington 0101A', 30) +
      pad('District 1', 25) +
      '01';
    expect(line262.length).toBe(262);
    const list = parseRiText(`${line262}\n`, 'rispec2023l.txt');
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      contestName: 'Senator in General Assembly District 1',
      jurisdictionText: 'Barrington',
      electionLabel: 'Special Election',
      candidates: [{ name: 'Synthetic Candidate', partyText: 'DEM', votes: 100, writeIn: false }],
    });
  });

  it('recognizes Official results on election pages by year and kind and rejects unofficial pages', async () => {
    const zipUrl = 'https://www.ri.gov/election/results/2024/general_election/data/rigen2024l.zip';
    const pageUrl = 'https://www.ri.gov/election/results/2024/general_election/';
    expect(riElectionPageUrl(zipUrl)).toBe(pageUrl);
    expect(
      riElectionPageUrl(
        'https://www.ri.gov/election/results/2018/statewide_primary/data/ripri2018l.zip',
      ),
    ).toBe('https://www.ri.gov/election/results/2018/statewide_primary/');
    expect(riElectionPageUrl('https://www.ri.gov/election/results/')).toBeNull();

    const stored = {
      date: GENERAL,
      objectKey: 'datasets/ri-boe-results-20241105/2026-12-15/rigen2024l.zip',
      url: zipUrl,
      sha256: 'c'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2026-12-15T00:00:00.000Z',
    };
    expect(riResults.certifiedLabelUrl?.(stored)).toBe(pageUrl);

    const officialHtml = new TextEncoder().encode(
      '<p class="status">Official results: Updated November 20, 2024 3:15 PM</p>',
    );
    const unofficialHtml = new TextEncoder().encode(
      '<p class="status">Unofficial results: Updated November 6, 2024 1:00 AM</p>',
    );
    expect(carriesCertifiedLabel(officialHtml, RI_CERTIFIED_LABEL)).toBe(true);
    expect(carriesCertifiedLabel(unofficialHtml, RI_CERTIFIED_LABEL)).toBe(false);

    const officialRun = scriptedRun((url) =>
      url === pageUrl ? { kind: 'body', contentType: 'text/html', body: officialHtml } : undefined,
    );
    expect(await certifiedPageSeen(officialRun.ctx, riResults, stored)).toBe(true);

    const unofficialRun = scriptedRun((url) =>
      url === pageUrl
        ? { kind: 'body', contentType: 'text/html', body: unofficialHtml }
        : undefined,
    );
    expect(await certifiedPageSeen(unofficialRun.ctx, riResults, stored)).toBe(false);
  });
});

function enText(text: string): { languageId: string; text: string }[] {
  return [{ languageId: 'en', text }];
}

function makeEnhancedPayload(input: {
  readonly electionName?: string;
  readonly electionDate?: string;
  readonly isOfficialResults?: boolean;
  readonly isPrimary?: boolean;
  readonly ballotItems: readonly Record<string, unknown>[];
}): Uint8Array {
  return new TextEncoder().encode(
    JSON.stringify({
      jurisdiction: { name: enText('Rhode Island') },
      election: {
        name: enText(input.electionName ?? 'Statewide General Election'),
        electionDate: input.electionDate ?? '2026-11-03',
        isOfficialResults: input.isOfficialResults ?? true,
        isPrimary: input.isPrimary ?? false,
      },
      ballotItems: input.ballotItems,
    }),
  );
}

function makeCandidateOption(
  name: string,
  voteCount: number,
  partyAbbr: string | null = null,
  extra?: { isWriteIn?: boolean; isQualifiedWriteIn?: boolean },
): Record<string, unknown> {
  return {
    name: enText(name),
    voteCount,
    party: partyAbbr === null ? null : { abbreviation: partyAbbr },
    isWriteIn: extra?.isWriteIn ?? false,
    isQualifiedWriteIn: extra?.isQualifiedWriteIn ?? false,
  };
}

describe('ri-boe-results Enhanced Voting portal', () => {
  it('parses the jurisdiction listing, selects elections deterministically, and builds data URLs', () => {
    const raw = new TextEncoder().encode(
      JSON.stringify({
        elections: [
          {
            publicElectionId: '2026StatewideGeneralElection',
            electionDate: '2026-11-03',
            name: enText('Statewide General Election'),
          },
          {
            publicElectionId: 'RI2026StatewidePrimary',
            electionDate: '2026-09-09',
            name: enText('2026 Statewide Primary'),
          },
          {
            publicElectionId: 'febspec26',
            electionDate: '2026-02-03',
            name: enText(
              'Special Election Coventry Town Council Districts 4 and 5 <br>Special Referendum Warwick',
            ),
          },
          {
            publicElectionId: '2026Recount',
            electionDate: '2026-11-03',
            name: enText('2026 Statewide General Recount'),
          },
        ],
      }),
    );
    const elections = parseRiJurisdiction(raw);
    expect(elections).toEqual([
      {
        id: '2026StatewideGeneralElection',
        date: '2026-11-03',
        name: 'Statewide General Election',
      },
      { id: 'RI2026StatewidePrimary', date: '2026-09-09', name: '2026 Statewide Primary' },
      {
        id: 'febspec26',
        date: '2026-02-03',
        name: 'Special Election Coventry Town Council Districts 4 and 5 Special Referendum Warwick',
      },
      { id: '2026Recount', date: '2026-11-03', name: '2026 Statewide General Recount' },
    ]);
    expect(selectRiEnhancedElection(elections, '2026-11-03')?.id).toBe(
      '2026StatewideGeneralElection',
    );
    expect(selectRiEnhancedElection(elections, '2026-09-09')?.id).toBe('RI2026StatewidePrimary');
    expect(selectRiEnhancedElection(elections, '2026-01-01')).toBeNull();
    expect(riElectionDataUrl('2026StatewideGeneralElection')).toBe(
      'https://electionresults.ri.gov/results/public/api/elections/RhodeIsland/2026StatewideGeneralElection/data',
    );
    expect(() => parseRiJurisdiction(new TextEncoder().encode('{bad'))).toThrow(ResultsFormatError);
    expect(() => parseRiJurisdiction(new TextEncoder().encode('{}'))).toThrow(ResultsFormatError);
  });

  it('splits Town: Office titles into jurisdictionText and strips Non-Partisan and party prefixes', () => {
    expect(normalizeRiContestTitle('Barrington: Town Council')).toEqual({
      contestName: 'Town Council',
      jurisdictionText: 'Barrington',
      partyPrefix: null,
    });
    expect(normalizeRiContestTitle('Central Falls: Non-Partisan City Council At-Large')).toEqual({
      contestName: 'City Council At-Large',
      jurisdictionText: 'Central Falls',
      partyPrefix: null,
    });
    expect(normalizeRiContestTitle('Cranston: City Council - City Wide')).toEqual({
      contestName: 'City Council - City Wide',
      jurisdictionText: 'Cranston',
      partyPrefix: null,
    });
    expect(normalizeRiContestTitle('Tiverton: Non-Partisan Town Council')).toEqual({
      contestName: 'Town Council',
      jurisdictionText: 'Tiverton',
      partyPrefix: null,
    });
    expect(normalizeRiContestTitle('DEM Cranston: City Council Ward 1')).toEqual({
      contestName: 'City Council Ward 1',
      jurisdictionText: 'Cranston',
      partyPrefix: 'DEM',
    });
    expect(normalizeRiContestTitle('Senator in General Assembly District 7')).toEqual({
      contestName: 'Senator in General Assembly District 7',
      jurisdictionText: null,
      partyPrefix: null,
    });
    expect(normalizeRiContestTitle('Governor')).toEqual({
      contestName: 'Governor',
      jurisdictionText: null,
      partyPrefix: null,
    });
  });

  it('parses Nov 3 2026 general election JSON: state offices, town councils, multi-winner seats, write-ins, ties, and drops ballot measures', async () => {
    const payload = makeEnhancedPayload({
      ballotItems: [
        {
          name: enText('Governor'),
          contestType: 'Candidate',
          voteFor: enText('Vote for 1'),
          partyName: 'NONPARTISAN',
          summaryResults: {
            ballotOptions: [
              makeCandidateOption('Helena Buonanno Foulkes (DEM)', 180000, 'DEM'),
              makeCandidateOption('Kenneth Block (Ind)', 99835, 'Ind'),
              makeCandidateOption('Aaron C. Guckian (REP)', 47402, 'REP'),
              makeCandidateOption('Write-in', 1148, null, { isWriteIn: true }),
            ],
          },
        },
        {
          name: enText('Representative in General Assembly District 39'),
          contestType: 'Candidate',
          voteFor: enText('Vote for 1'),
          partyName: 'NONPARTISAN',
          summaryResults: {
            ballotOptions: [
              makeCandidateOption('Megan L. Cotter (Dem)', 4210, 'DEM'),
              makeCandidateOption('Justin K. Price (REP)', 3890, 'REP'),
              makeCandidateOption('Write-in', 14, null, { isWriteIn: true }),
            ],
          },
        },
        {
          name: enText('Barrington: Town Council'),
          contestType: 'Candidate',
          voteFor: enText('Vote for 2'),
          partyName: 'NONPARTISAN',
          summaryResults: {
            ballotOptions: [
              makeCandidateOption('Kate Berard (DEM)', 5120, 'DEM'),
              makeCandidateOption('Carl P. Kustell (DEM)', 4875, 'DEM'),
              makeCandidateOption('Robert Humm (Ind)', 3100, 'Ind'),
              makeCandidateOption('Write-in', 45, null, { isWriteIn: true }),
            ],
          },
        },
        {
          name: enText('Central Falls: Non-Partisan City Council At-Large'),
          contestType: 'Candidate',
          voteFor: enText('Vote for 2'),
          partyName: 'NONPARTISAN',
          summaryResults: {
            ballotOptions: [
              makeCandidateOption('Jessica Vega', 2105, 'NON'),
              makeCandidateOption('Jonathan Acosta', 1940, 'NON'),
              makeCandidateOption('Maria Silva', 1120, 'NON'),
              makeCandidateOption('Write-in', 32, null, { isWriteIn: true }),
            ],
          },
        },
        {
          name: enText('Glocester: Non-Partisan School Committee'),
          contestType: 'Candidate',
          voteFor: enText('Vote for 3'),
          partyName: 'NONPARTISAN',
          summaryResults: {
            ballotOptions: [
              makeCandidateOption('Heidi Marie Andrews', 2057, 'NON'),
              makeCandidateOption('Brian J. Kelly', 1406, 'NON'),
              makeCandidateOption('Sheri Lynn Chandler', 1293, 'NON'),
              makeCandidateOption('Gary A. King', 1293, 'NON'),
              makeCandidateOption('Write-in', 77, null, { isWriteIn: true }),
            ],
          },
        },
        {
          name: enText('Foster: Town Council'),
          contestType: 'Candidate',
          voteFor: enText('Vote for 5'),
          partyName: 'NONPARTISAN',
          summaryResults: {
            ballotOptions: [
              makeCandidateOption('Denise L. DiFranco (REP)', 1800, 'REP'),
              makeCandidateOption('Chris Stone (REP)', 1700, 'REP'),
              makeCandidateOption('Write-in', 2953, null, { isWriteIn: true }),
            ],
          },
        },
        {
          name: enText('1. HIGHER EDUCATION FACILITIES - $275,000,000'),
          contestType: 'BallotMeasure',
          voteFor: enText('Vote for 1'),
          partyName: 'NONPARTISAN',
          summaryResults: {
            ballotOptions: [
              makeCandidateOption('Approve', 220000, null),
              makeCandidateOption('Reject', 130000, null),
            ],
          },
        },
      ],
    });

    const tallies = await riResults.parse(payload, '2026-11-03');
    // 6 candidate contests; the BallotMeasure is excluded.
    expect(tallies).toHaveLength(6);
    expect(
      tallies.map((t) => [t.contestName, t.jurisdictionText, t.districtText, t.magnitude]),
    ).toEqual([
      ['City Council At-Large', 'Central Falls', null, 2],
      ['Governor', null, null, 1],
      ['Representative in General Assembly District 39', null, 'District 39', 1],
      ['School Committee', 'Glocester', null, 3],
      ['Town Council', 'Barrington', null, 2],
      ['Town Council', 'Foster', null, 5],
    ]);

    const gov = find(tallies, 'Governor');
    expect(gov).toMatchObject({
      partyText: null,
      electionLabel: 'Statewide General Election',
      magnitude: 1,
      writeInTotal: 1148,
    });
    expect(votes(gov)).toEqual([
      ['Aaron C. Guckian', 'REP', 47402],
      ['Helena Buonanno Foulkes', 'DEM', 180000],
      ['Kenneth Block', 'Ind', 99835],
    ]);

    // Case-insensitive trailing party suffix `(Dem)` with party abbreviation `DEM`.
    const house39 = find(tallies, 'Representative in General Assembly District 39');
    expect(votes(house39)).toEqual([
      ['Justin K. Price', 'REP', 3890],
      ['Megan L. Cotter', 'DEM', 4210],
    ]);

    // Non-partisan contest drops `Non-Partisan` prefix and clears `NON` candidate party.
    const cf = find(tallies, 'City Council At-Large');
    expect(cf).toMatchObject({
      jurisdictionText: 'Central Falls',
      partyText: null,
      magnitude: 2,
      writeInTotal: 32,
    });
    expect(votes(cf)).toEqual([
      ['Jessica Vega', null, 2105],
      ['Jonathan Acosta', null, 1940],
      ['Maria Silva', null, 1120],
    ]);

    // Multi-winner Barrington Town Council produces 2 winners via tallyToResult.
    const barrington = tallies.find(
      (t) => t.contestName === 'Town Council' && t.jurisdictionText === 'Barrington',
    );
    if (barrington === undefined) throw new Error('missing Barrington Town Council tally');
    const barringtonResult = tallyToResult({
      tally: barrington,
      officeSlug: 'ri-barrington-council',
      electionDate: '2026-11-03',
      kind: 'general',
      party: null,
      magnitude: barrington.magnitude,
      electionKey: null,
      turnoutClass: 'midterm_general',
      certified: true,
      sourceUrl: riElectionDataUrl('2026StatewideGeneralElection'),
      checkedAt: '2026-12-26T00:00:00.000Z',
    });
    expect('skipped' in barringtonResult).toBe(false);
    if (!('skipped' in barringtonResult)) {
      expect(barringtonResult.candidates).not.toBeNull();
      if (barringtonResult.candidates !== null) {
        expect(barringtonResult.candidates.filter((c) => c.winner).map((c) => c.name)).toEqual([
          'Kate Berard',
          'Carl P. Kustell',
        ]);
      }
    }

    // Glocester tie at the 3rd seat cutoff seats the two clear winners above the tie and holds
    // the tied 3rd-place candidates without a margin.
    const glocester = find(tallies, 'School Committee');
    const glocesterResult = tallyToResult({
      tally: glocester,
      officeSlug: 'ri-glocester-school',
      electionDate: '2026-11-03',
      kind: 'general',
      party: null,
      magnitude: glocester.magnitude,
      electionKey: null,
      turnoutClass: 'midterm_general',
      certified: true,
      sourceUrl: riElectionDataUrl('2026StatewideGeneralElection'),
      checkedAt: '2026-12-26T00:00:00.000Z',
    });
    expect('skipped' in glocesterResult).toBe(false);
    if (!('skipped' in glocesterResult)) {
      expect(glocesterResult.margin_votes).toBeNull();
      expect(glocesterResult.candidates?.filter((c) => c.winner).map((c) => c.name)).toEqual([
        'Heidi Marie Andrews',
        'Brian J. Kelly',
      ]);
    }

    // Foster Town Council: aggregate write-in leads, never emitted as a named candidate.
    const foster = tallies.find(
      (t) => t.contestName === 'Town Council' && t.jurisdictionText === 'Foster',
    );
    expect(foster).toMatchObject({ writeInTotal: 2953, magnitude: 5 });
    expect(foster?.candidates.map((c) => c.name)).toEqual(['Chris Stone', 'Denise L. DiFranco']);
  });

  it('parses primary Enhanced Voting JSON with leading party codes and non-partisan locals', () => {
    const payload = makeEnhancedPayload({
      electionName: '2026 Statewide Primary',
      electionDate: '2026-09-09',
      isPrimary: true,
      ballotItems: [
        {
          name: enText('DEM Cranston: City Council Ward 1'),
          contestType: 'Candidate',
          voteFor: enText('Vote for 1'),
          partyName: 'DEMOCRAT',
          summaryResults: {
            ballotOptions: [
              makeCandidateOption('Lammis J. Vargas', 1420, 'DEM'),
              makeCandidateOption('Challenger One', 810, 'DEM'),
            ],
          },
        },
        {
          name: enText('East Providence: Non-Partisan City Council Ward 1'),
          contestType: 'Candidate',
          voteFor: enText('Vote for 1'),
          partyName: 'NONPARTISAN',
          summaryResults: {
            ballotOptions: [
              makeCandidateOption('Frank Rego', 980, 'NON'),
              makeCandidateOption('Challenger Two', 510, 'NON'),
            ],
          },
        },
      ],
    });
    const tallies = parseRiEnhancedData(payload);
    expect(tallies).toHaveLength(2);
    expect(tallies[0]).toMatchObject({
      contestName: 'City Council Ward 1',
      jurisdictionText: 'Cranston',
      partyText: 'DEM',
      electionLabel: '2026 Statewide Primary',
    });
    expect(tallies[1]).toMatchObject({
      contestName: 'City Council Ward 1',
      jurisdictionText: 'East Providence',
      partyText: null,
      electionLabel: '2026 Statewide Primary',
    });
  });

  it('merges dates across both portals, downloads Enhanced Voting JSON, and reads isOfficialResults', async () => {
    const index = await sample('index.html');
    const general2024 = await sample('statewide-2024-general_election.json');
    const jurisdictionJson = new TextEncoder().encode(
      JSON.stringify({
        elections: [
          {
            publicElectionId: '2026StatewideGeneralElection',
            electionDate: '2026-11-03',
            name: enText('Statewide General Election'),
          },
        ],
      }),
    );
    const officialPayload = makeEnhancedPayload({
      isOfficialResults: true,
      ballotItems: [
        {
          name: enText('Barrington: Town Council'),
          contestType: 'Candidate',
          voteFor: enText('Vote for 2'),
          partyName: 'NONPARTISAN',
          summaryResults: {
            ballotOptions: [makeCandidateOption('Kate Berard (DEM)', 5120, 'DEM')],
          },
        },
      ],
    });
    const unofficialPayload = makeEnhancedPayload({
      isOfficialResults: false,
      ballotItems: [],
    });
    const dataUrl2026 = riElectionDataUrl('2026StatewideGeneralElection');

    const { ctx } = scriptedRun((url) => {
      if (url === RI_INDEX_URL)
        return { kind: 'body', contentType: 'text/html', body: index.bytes };
      if (url === general2024.url)
        return { kind: 'body', contentType: 'application/json', body: general2024.bytes };
      if (url === RI_JURISDICTION_URL)
        return { kind: 'body', contentType: 'application/json', body: jurisdictionJson };
      if (url === dataUrl2026)
        return { kind: 'body', contentType: 'application/json', body: officialPayload };
      return undefined;
    });

    expect(await riResults.listDates(ctx)).toEqual([GENERAL, '2026-11-03']);
    const stored = await riResults.fetchDate(ctx, '2026-11-03', null);
    if (stored === null) throw new Error('missing stored 2026-11-03 export');
    expect(stored).toMatchObject({
      date: '2026-11-03',
      url: dataUrl2026,
    });
    expect(riResults.certifiedLabelUrl?.(stored)).toBeNull();
    expect(await riResults.certifiedStored?.(stored, officialPayload)).toBe(true);
    expect(await riResults.certifiedStored?.(stored, unofficialPayload)).toBe(false);
    // Legacy zip bytes return false from certifiedStored so certifiedLabelUrl handles them.
    const zip = await sample('rigen2024l.zip');
    expect(await riResults.certifiedStored?.(stored, zip.bytes)).toBe(false);
  });

  it('classifies daily jurisdiction elections, detects new election IDs, and identifies intervening council special municipalities', () => {
    const prior = [
      {
        id: 'decspec25',
        date: '2025-12-02',
        name: 'Special Elections Charlestown Town Council, North Providence Town Council District 2, Providence City Council Ward 2',
      },
      {
        id: 'westwarwickspec25',
        date: '2025-10-08',
        name: 'Special Election West Warwick Referendum',
      },
      {
        id: 'spec25',
        date: '2025-07-08',
        name: 'Special Election Central Falls City Council Ward 4 & Referendum and Special Election Senate District 4 Primary',
      },
      {
        id: 'febspec26',
        date: '2026-02-03',
        name: 'Special Election Coventry Town Council Districts 4 and 5 Special Referenda North Smithfield Special Referendum Warwick',
      },
    ];
    const current = [
      ...prior,
      {
        id: '2026StatewideGeneralElection',
        date: '2026-11-03',
        name: 'Statewide General Election',
      },
      {
        id: 'jan27spec',
        date: '2027-02-02',
        name: 'Special Election West Warwick School Committee Ward 5',
      },
    ];

    const decSpec = prior[0];
    const wwRef = prior[1];
    if (!decSpec || !wwRef) throw new Error('missing test election');
    expect(classifyRiEnhancedElection(decSpec)).toMatchObject({
      kind: 'special',
      hasCandidateSeat: true,
      municipalities: ['Charlestown', 'North Providence', 'Providence'],
      candidateSeatMunicipalities: ['Charlestown', 'North Providence', 'Providence'],
    });
    expect(classifyRiEnhancedElection(wwRef)).toMatchObject({
      kind: 'referendum_only',
      hasCandidateSeat: false,
      municipalities: ['West Warwick'],
      candidateSeatMunicipalities: [],
    });

    const diff = detectRiJurisdictionChanges(prior, current);
    expect(diff.added.map((e) => e.id)).toEqual(['2026StatewideGeneralElection', 'jan27spec']);
    expect(diff.removed).toEqual([]);
    expect(diff.total).toBe(6);

    const intervening = riInterveningSpecialMunicipalities(current, '2024-11-05', '2026-11-03');
    expect(intervening.has('central falls')).toBe(true);
    expect(intervening.has('coventry')).toBe(true);
    expect(intervening.has('north providence')).toBe(true);
    expect(intervening.has('providence')).toBe(true);
    expect(intervening.has('charlestown')).toBe(true);
    // Referendum-only West Warwick, North Smithfield, and Warwick clauses are NOT candidate-seat replacements.
    expect(intervening.has('west warwick')).toBe(false);
    expect(intervening.has('north smithfield')).toBe(false);
    expect(intervening.has('warwick')).toBe(false);
  });

  it('drops temporary Charter Review Commission contests and holds write-in displaced seats and cutoff ties', () => {
    const payload = makeEnhancedPayload({
      isOfficialResults: true,
      ballotItems: [
        {
          name: enText('Warren: Non-Partisan Charter Review Commission'),
          contestType: 'Candidate',
          voteFor: enText('Vote for 9'),
          partyName: 'NONPARTISAN',
          summaryResults: {
            ballotOptions: [
              makeCandidateOption('Alex Rivera', 2063, 'NON'),
              { name: enText('Write-in'), voteCount: 278, isWriteIn: true },
            ],
          },
        },
        {
          name: enText('Foster: Town Council'),
          contestType: 'Candidate',
          voteFor: enText('Vote for 5'),
          partyName: 'NONPARTISAN',
          summaryResults: {
            ballotOptions: [
              makeCandidateOption('Casey Monroe (Ind)', 1001, 'Ind'),
              makeCandidateOption('Pat Avery (REP)', 884, 'REP'),
              makeCandidateOption('Jordan Patino (REP)', 798, 'REP'),
              makeCandidateOption('Morgan Quinn (REP)', 758, 'REP'),
              makeCandidateOption('Taylor Brooks (REP)', 697, 'REP'),
              { name: enText('Write-in'), voteCount: 2953, isWriteIn: true },
            ],
          },
        },
        {
          name: enText('Glocester: Non-Partisan School Committee'),
          contestType: 'Candidate',
          voteFor: enText('Vote for 3'),
          partyName: 'NONPARTISAN',
          summaryResults: {
            ballotOptions: [
              makeCandidateOption('Robin Ellis', 2057, 'NON'),
              makeCandidateOption('Drew Harper', 1406, 'NON'),
              makeCandidateOption('Samir Patel', 1293, 'NON'),
              makeCandidateOption('Jamie Lane', 1293, 'NON'),
              { name: enText('Write-in'), voteCount: 77, isWriteIn: true },
            ],
          },
        },
        {
          name: enText('Tiverton: Non-Partisan Budget Committee'),
          contestType: 'Candidate',
          voteFor: enText('Vote for 4'),
          partyName: 'NONPARTISAN',
          summaryResults: {
            ballotOptions: [{ name: enText('Write-in'), voteCount: 260, isWriteIn: true }],
          },
        },
      ],
    });

    const tallies = parseRiEnhancedData(payload);
    // Temporary Charter Review Commission is excluded (sorted by contestName).
    expect(tallies.map((t) => [t.jurisdictionText, t.contestName])).toEqual([
      ['Tiverton', 'Budget Committee'],
      ['Glocester', 'School Committee'],
      ['Foster', 'Town Council'],
    ]);

    const runTally = (tally: ContestTally, officeSlug: string) =>
      tallyToResult({
        tally,
        officeSlug,
        electionDate: '2026-11-03',
        kind: 'general',
        party: null,
        magnitude: tally.magnitude,
        electionKey: null,
        turnoutClass: 'midterm_general',
        certified: true,
        sourceUrl: riElectionDataUrl('2026StatewideGeneralElection'),
        checkedAt: '2026-12-29T00:00:00.000Z',
      });

    const [tivertonTally, glocesterTally, fosterTally] = tallies;
    if (tivertonTally === undefined || glocesterTally === undefined || fosterTally === undefined) {
      throw new Error('expected 3 parsed contests');
    }

    const tiverton = runTally(tivertonTally, 'ri-tiverton-budget');
    expect('skipped' in tiverton).toBe(false);
    if (!('skipped' in tiverton)) {
      // Write-in-only contest: no named winners emitted.
      expect(tiverton.candidates?.filter((c) => c.winner) ?? []).toEqual([]);
    }

    const glocester = runTally(glocesterTally, 'ri-glocester-school');
    expect('skipped' in glocester).toBe(false);
    if (!('skipped' in glocester)) {
      // Tied cutoff at 3rd seat (1293-1293): top 2 clear winners kept, tied 3rd seat held.
      expect(glocester.candidates?.filter((c) => c.winner).map((c) => c.name)).toEqual([
        'Robin Ellis',
        'Drew Harper',
      ]);
      expect(glocester.margin_votes).toBeNull();
    }

    const foster = runTally(fosterTally, 'ri-foster-council');
    expect('skipped' in foster).toBe(false);
    if (!('skipped' in foster)) {
      // With 2,953 aggregate write-ins across 5 seats, at most 3 write-ins can pass 884 votes:
      // the top 2 printed candidates are mathematically safe, while seats 3-5 are held for the
      // certified local canvassers' write-in tally.
      expect(foster.candidates?.filter((c) => c.winner).map((c) => c.name)).toEqual([
        'Casey Monroe',
        'Pat Avery',
      ]);
    }
  });
});
