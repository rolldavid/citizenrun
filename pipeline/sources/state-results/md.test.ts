import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scriptedRun } from '../dataset.fixtures.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  MD_CERTIFIED_LABEL,
  MD_LAYOUTS,
  MD_SOURCES,
  SOURCE,
  SOURCE_IDS,
  isMdOfficialPage,
  mdCountyResultLinks,
  mdDataPageUrls,
  mdPartDate,
  mdPartLink,
  mdPrimaryDate,
  mdResultsPageUrl,
  parseMdCountyResultsHtml,
  parseMdText,
} from './md.ts';
import { certifiedPageSeen, readDateTallies } from './store.ts';
import { mdLocalParseContext } from '../../filings/adapters/md-sbe-local/__fixtures__/zz-parse-context.fixtures.ts';
import { mdStatewideParseContext } from '../../filings/adapters/md-sbe-statewide/__fixtures__/zz-parse-context.fixtures.ts';
import { filingParty } from '../../filings/status-map.ts';
import type { ParseContext } from '../../filings/types.ts';
import { PartiesFileSchema } from '../../lib/data-files.ts';
import { dataDir } from '../../lib/paths.ts';
import { parseYamlWith } from '../../lib/yaml.ts';
import { fixtureFilingRow } from '../../testing/filings.ts';
import { MD_RESULTS_RULES, mdResultDistrictText, resolveOffice } from './contest-maps/md.ts';
import { contestRow, resolveResultContest } from './contest.ts';
import { decodeText } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource } from './types.ts';

const DIR = join(import.meta.dirname, '../__fixtures__/state-results-2/md');

async function sample(file: string): Promise<{ bytes: Uint8Array; url: string }> {
  const { bytes, meta } = await readSavedSample(join(DIR, file));
  return { bytes, url: meta.url };
}

function find(list: readonly ContestTally[], name: string, district: string | null = null) {
  const found = list.find((t) => t.contestName === name && t.districtText === district);
  if (found === undefined) throw new Error(`no contest ${name}`);
  return found;
}

function votes(t: ContestTally): [string, number, boolean][] {
  return t.candidates.map((c) => [c.name, c.votes, c.writeIn]);
}

function part(id: string): StateResultsSource {
  const found = MD_SOURCES.find((source) => source.id === id);
  if (found === undefined) throw new Error(`no part ${id}`);
  return found;
}

const GENERAL = part('md-sbe-results');
const DEMOCRATIC = part('md-sbe-results-dem');
const NONPARTISAN = part('md-sbe-results-np');

describe('md-sbe-results parse', () => {
  it('reads the 2022 general: county contests, and a statewide contest joined over its counties', async () => {
    const list = await GENERAL.parse((await sample('GG22_AllPrecincts.csv')).bytes, '2022-11-08');
    // Hand-checked against the file: every precinct's five vote columns summed.
    expect(list.map((t) => t.contestName)).toEqual([
      'Board of Education',
      'County Commissioner',
      'Governor / Lt. Governor',
      'Mayor of Cumberland',
    ]);
    const governor = find(list, 'Governor / Lt. Governor');
    // Allegany's and Caroline's rows name the same candidates, so they are one contest.
    expect(governor).toMatchObject({ jurisdictionText: null, partyText: null, writeInTotal: 41 });
    expect(votes(governor)).toEqual([
      ['Dan Cox and Gordana Schifanelli', 21014, false],
      ['David Harding and Cathy White', 431, false],
      ['David Lashar and Christiana Logansmith', 480, false],
      ['Kyle Sefcik and Katie Lee', 4, true],
      ['Nancy Wallace and Patrick Elder', 213, false],
      ['Wes Moore and Aruna Miller', 10243, false],
    ]);
    const board = find(list, 'Board of Education');
    expect(board).toMatchObject({
      jurisdictionText: 'Allegany County',
      magnitude: 3,
      writeInTotal: 123,
    });
    expect(board.candidates.filter((c) => c.isWinner).map((c) => c.name)).toEqual([
      'Bob Farrell',
      'David A. Bohn',
      'Lori D. Lepley',
    ]);
    expect(votes(board)).toEqual([
      ['Bob Farrell', 9230, false],
      ['David A. Bohn', 9678, false],
      ['Janet Heavner', 7488, false],
      ['Linda M. Widmyer', 7837, false],
      ['Lori D. Lepley', 8569, false],
      ['Meggin Miller', 4874, false],
    ]);
    expect(governor.magnitude).toBe(1);
    expect(governor.candidates.filter((c) => c.isWinner).map((c) => c.name)).toEqual([
      'Wes Moore and Aruna Miller',
    ]);
    expect(find(list, 'County Commissioner').magnitude).toBe(3);
    expect(find(list, 'Mayor of Cumberland').magnitude).toBe(1);
    expect(votes(find(list, 'Mayor of Cumberland'))).toEqual([['Raymond M. Morriss', 4250, false]]);
    expect(
      find(list, 'County Commissioner').candidates.find((c) => c.name === 'Dave Caporale'),
    ).toMatchObject({ votes: 15325, partyText: 'REP', isWinner: true });
  });

  it('a retention vote, with votes against, is no candidate contest', async () => {
    const { bytes } = await sample('GG22_AllPrecincts.csv');
    expect(decodeText(bytes)).toContain('"Judge Spec Appeal at Lg"');
    const list = parseMdText(decodeText(bytes), 'general');
    expect(list.some((t) => t.contestName === 'Judge Spec Appeal at Lg')).toBe(false);
  });

  it('reads the file as published, with CRLF line ends and a space after each line', async () => {
    const text = decodeText((await sample('GG22_AllPrecincts.csv')).bytes);
    // The saved file's lines end `" ` before the line end, as the published file's do.
    expect(text.split('\n', 1)[0]).toMatch(/" $/u);
    expect(parseMdText(text.replaceAll('\n', '\r\n'), 'general')).toEqual(
      parseMdText(text, 'general'),
    );
  });

  it('reads a party primary with its party', async () => {
    const list = await DEMOCRATIC.parse(
      (await sample('GP22_AllPrecinctsDemocratic.csv')).bytes,
      '2022-07-19',
    );
    expect(list).toHaveLength(2);
    const commissioner = find(list, 'County Commissioner', '01');
    expect(commissioner).toMatchObject({
      jurisdictionText: 'Allegany County',
      partyText: 'Democratic',
    });
    expect(votes(commissioner)).toEqual([['Anthony M. Joseph', 2286, false]]);
    const governor = find(list, 'Governor / Lt. Governor');
    expect(governor.candidates).toHaveLength(10);
    expect(governor.candidates.find((c) => c.name === 'Wes Moore and Aruna Miller')?.votes).toBe(
      520,
    );
  });

  it('reads the non-partisan primary ballot without a party', async () => {
    const list = await NONPARTISAN.parse(
      (await sample('GP22_AllPrecinctsNon-partisian.csv')).bytes,
      '2022-07-19',
    );
    const board = find(list, 'Board of Education');
    expect(board.partyText).toBeNull();
    expect(board.candidates.map((c) => [c.name, c.votes])).toContainEqual([
      'Keesha Marie McClellan',
      1351,
    ]);
  });

  it('reads the 2020 general by its total column, the county named from its code', async () => {
    const list = await GENERAL.parse(
      (await sample('All_By_Precinct_2020_General.csv')).bytes,
      '2020-11-03',
    );
    const president = find(list, 'President - Vice Pres');
    expect(president).toMatchObject({ jurisdictionText: 'Allegany County', writeInTotal: 94 });
    expect(votes(president).filter(([, , writeIn]) => !writeIn)).toEqual([
      ['Donald J. Trump', 20886, false],
      ['Howie Gresham Hawkins', 120, false],
      ['Jerome M. Segal', 39, false],
      ['Jo Jorgensen', 308, false],
      ['Joe Biden', 9158, false],
    ]);
    expect(president.candidates.find((c) => c.name === 'Albert Raley')).toMatchObject({
      votes: 18,
      writeIn: true,
    });
    expect(find(list, 'Board of Education').writeInTotal).toBe(273);
  });

  it('an unknown header fails', async () => {
    const text = decodeText((await sample('GG22_AllPrecincts.csv')).bytes).replace(
      '"Office Name"',
      '"Contest"',
    );
    expect(() => parseMdText(text, 'general')).toThrow(ResultsFormatError);
  });

  it('malformed file', async () => {
    const text = decodeText((await sample('GG22_AllPrecincts.csv')).bytes);
    await expect(
      GENERAL.parse(new TextEncoder().encode(text.slice(0, 5000)), '2022-11-08'),
    ).rejects.toThrow(ResultsFormatError);
  });

  it('the layouts are the saved files’ headers', async () => {
    const headers = await Promise.all(
      [
        'GG22_AllPrecincts.csv',
        'GP22_AllPrecinctsDemocratic.csv',
        'All_By_Precinct_2020_General.csv',
      ].map(async (file) => {
        const [line] = decodeText((await sample(file)).bytes).split('\n');
        return (line ?? '').trim().replaceAll('"', '').split(',');
      }),
    );
    expect(headers).toEqual(MD_LAYOUTS.map((layout) => layout.header));
  });
});

describe('md-sbe-results data pages', () => {
  it('each part has its file on the year’s data page', async () => {
    const page = await sample('election_data-2022.html');
    const html = decodeText(page.bytes);
    expect(page.url).toBe(mdDataPageUrls(2022)[0]);
    expect(mdPartLink(html, page.url, 'general')).toBe((await sample('GG22_AllPrecincts.csv')).url);
    expect(mdPartLink(html, page.url, 'democratic')).toBe(
      (await sample('GP22_AllPrecinctsDemocratic.csv')).url,
    );
    expect(mdPartLink(html, page.url, 'nonpartisan')).toBe(
      (await sample('GP22_AllPrecinctsNon-partisian.csv')).url,
    );
    expect(mdPartLink(html, page.url, 'republican')).toMatch(/GP22_AllPrecinctsRepublican\.csv$/u);
    expect(mdPartLink('<html><body></body></html>', page.url, 'general')).toBeNull();
  });

  it('the primary is the rules module’s, and the parts read from 2020 on', () => {
    expect(mdPrimaryDate(2022)).toBe('2022-07-19');
    expect(mdPrimaryDate(2020)).toBe('2020-06-02');
    expect(mdPartDate('general', 2024)).toBe('2024-11-05');
    expect(mdPartDate('democratic', 2024)).toBe('2024-05-14');
    expect(mdPartDate('general', 2018)).toBeNull();
    expect(mdPartDate('general', 2023)).toBeNull();
  });

  it('downloads a part through the fetch layer, the data page read once', async () => {
    const page = await sample('election_data-2022.html');
    const general = await sample('GG22_AllPrecincts.csv');
    const democratic = await sample('GP22_AllPrecinctsDemocratic.csv');
    const { ctx, fetcher } = scriptedRun((url) => {
      if (url === page.url) return { kind: 'body', contentType: 'text/html', body: page.bytes };
      if (url === general.url)
        return { kind: 'body', contentType: 'text/csv', body: general.bytes };
      if (url === democratic.url) {
        return { kind: 'body', contentType: 'text/csv', body: democratic.bytes };
      }
      return undefined;
    }, new Date('2026-12-14T12:00:00.000Z'));
    expect(await GENERAL.listDates(ctx)).toEqual([
      '2020-11-03',
      '2022-11-08',
      '2024-11-05',
      '2026-11-03',
    ]);
    expect(await GENERAL.fetchDate(ctx, '2022-11-08', null)).toMatchObject({
      date: '2022-11-08',
      url: general.url,
    });
    expect(await DEMOCRATIC.fetchDate(ctx, '2022-07-19', null)).toMatchObject({
      url: democratic.url,
    });
    // A date that is not the part's asks for nothing.
    expect(await DEMOCRATIC.fetchDate(ctx, '2022-11-08', null)).toBeNull();
    expect(await GENERAL.fetchDate(ctx, '2022-02-01', null)).toBeNull();
    expect(fetcher.requests.map((r) => [r.mode, r.url])).toEqual([
      ['fetch', page.url],
      ['download', general.url],
      ['download', democratic.url],
    ]);
  });

  it('is Maryland’s export, in four parts read through the inventory', () => {
    expect(SOURCE).toBe(GENERAL);
    expect(MD_SOURCES.map((source) => source.id)).toEqual([...SOURCE_IDS]);
    for (const source of MD_SOURCES) {
      expect(source).toMatchObject({
        state: 'MD',
        status: 'export',
        resolver: 'inventory',
        certifiedLabel: MD_CERTIFIED_LABEL,
        parserVersion: 3,
      });
    }
    expect(
      mdResultsPageUrl(
        'https://elections.maryland.gov/elections/2026/election_data/GG26_AllPrecincts.csv',
        'general',
      ),
    ).toBe('https://elections.maryland.gov/elections/2026/general_results/index.html');
    expect(
      mdResultsPageUrl(
        'https://elections.maryland.gov/elections/archive/2022/election_data/GP22_AllPrecinctsDemocratic.csv',
        'democratic',
      ),
    ).toBe('https://elections.maryland.gov/elections/archive/2022/primary_results/index.html');
  });

  it('caches tallies with isWinner and verifies Official status from the results summary page', async () => {
    const general = await sample('GG22_AllPrecincts.csv');
    const summaryUrl = mdResultsPageUrl(general.url, 'general');
    if (summaryUrl === null) throw new Error('expected results summary URL');

    const officialRun = scriptedRun((url) => {
      if (url === summaryUrl) {
        return {
          kind: 'body',
          contentType: 'text/html',
          body: '<html><body><h1>Official 2022 Gubernatorial General Election Results</h1></body></html>',
        };
      }
      return undefined;
    });
    const objectKey = 'datasets/md-sbe-results-20221108/2022-12-01/GG22_AllPrecincts.csv';
    const written = await officialRun.bucket.putBytes(objectKey, general.bytes, 'text/csv');
    const stored = {
      date: '2022-11-08',
      objectKey,
      url: general.url,
      sha256: written.sha256,
      etag: null,
      lastModified: null,
      fetchedAt: '2022-12-01T12:00:00.000Z',
    };

    expect(await certifiedPageSeen(officialRun.ctx, GENERAL, stored)).toBe(true);
    const { read, failed } = await readDateTallies(
      officialRun.ctx,
      GENERAL,
      '2022-11-08',
      [stored],
      true,
      true,
    );
    expect(failed).toEqual([]);
    expect(read).toHaveLength(1);
    expect(read[0]?.certifiedStated).toBe(true);
    expect(read[0]?.tallies.find((t) => t.contestName === 'Board of Education')?.magnitude).toBe(3);

    const unofficialRun = scriptedRun((url) => {
      if (url === summaryUrl) {
        return {
          kind: 'body',
          contentType: 'text/html',
          body: '<html><body><h1>Unofficial 2022 Gubernatorial General Election Results</h1></body></html>',
        };
      }
      return undefined;
    });
    expect(await certifiedPageSeen(unofficialRun.ctx, GENERAL, stored)).toBe(false);
  });

  it('preserves county jurisdiction on write-in-only contests where no candidate ran and keeps empty contests separate by county', () => {
    const csv = [
      '"County","County Name","Election District - Precinct","Congressional","Legislative","Office Name","Office District","Candidate Name","Party","Winner","Write-In?","Early Votes","Early Votes Against","Election Night Votes","Election Night Votes Against","Mail-In Ballot 1 Votes","Mail-In Ballot 1 Votes Against","Provisional Votes","Provisional Votes Against","Mail-In Ballot 2 Votes","Mail-In Ballot 2 Votes Against" ',
      '"12","Garrett County","001-000","06","01A","Board of Education","003","Other Write-Ins","","","Y","2","","14","","3","","1","","0","" ',
      '"12","Garrett County","002-000","06","01A","Board of Education","003","Other Write-Ins","","","Y","1","","9","","0","","0","","0","" ',
      '"06","Caroline County","001-000","01","36","Board of Education","003","Other Write-Ins","","","Y","0","","5","","1","","0","","0","" ',
    ].join('\n');

    const tallies = parseMdText(csv, 'general');
    expect(tallies).toEqual([
      {
        contestName: 'Board of Education',
        jurisdictionText: 'Caroline County',
        districtText: '003',
        partyText: null,
        electionLabel: null,
        magnitude: null,
        candidates: [],
        writeInTotal: 6,
      },
      {
        contestName: 'Board of Education',
        jurisdictionText: 'Garrett County',
        districtText: '003',
        partyText: null,
        electionLabel: null,
        magnitude: null,
        candidates: [],
        writeInTotal: 30,
      },
    ]);
  });
});

/** The results repair's cut of the 2022 general file: Kent County and two contests of Caroline County. */
const REPAIR_DIR = join(import.meta.dirname, '../../__fixtures__/state-results/md');

function repairBytes(file: string): Uint8Array {
  return new Uint8Array(readFileSync(join(REPAIR_DIR, file)));
}

function one(list: readonly ContestTally[], name: string, district: string | null) {
  const found = list.filter((t) => t.contestName === name && t.districtText === district);
  if (found.length !== 1) throw new Error(`not one contest ${name} ${String(district)}`);
  return found[0] as ContestTally;
}

describe("md-sbe-results over the results repair's cut of the 2022 general", () => {
  it('reads the hand-summed contests', async () => {
    const list = await GENERAL.parse(repairBytes('GG22_AllPrecincts-cut.csv'), '2022-11-08');
    // Kent County's 15 contests less its retention question, and Caroline County's two parts:
    // House of Delegates 36 joins Kent's, 37B and the board seat stand alone.
    expect(list).toHaveLength(16);
    // Hand-summed from the fixture: every voting method's column of each precinct row.
    const sheriff = one(list, 'Sheriff', null);
    expect(sheriff).toMatchObject({
      jurisdictionText: 'Kent County',
      magnitude: 1,
      writeInTotal: 143,
    });
    expect(
      sheriff.candidates.map((c) => [c.name, c.partyText, c.votes, c.writeIn, c.isWinner]),
    ).toEqual([['Dennis W. Hickman, Jr.', 'REP', 6131, false, true]]);
    const delegates = one(list, 'House of Delegates', '36');
    expect(delegates.jurisdictionText).toBeNull();
    expect(delegates.magnitude).toBe(3);
    expect(delegates.writeInTotal).toBe(522 + 141);
    expect(delegates.candidates.map((c) => [c.name, c.votes, c.isWinner])).toEqual([
      ['Jay A. Jacobs', 5939 + 3032, true],
      ['Jeff Ghrist', 5167 + 3200, true],
      ['Steve Arentz', 5017 + 3024, true],
    ]);
    const delegates37b = one(list, 'House of Delegates', '37B');
    expect(delegates37b.magnitude).toBe(2);
    expect(delegates37b.candidates.filter((c) => c.isWinner).map((c) => c.name)).toEqual([
      'Christopher T. Adams',
      'Tom Hutchinson',
    ]);
    const board = one(list, 'Board of Education', '003');
    expect(board.jurisdictionText).toBe('Caroline County');
    expect(board.magnitude).toBe(1);
    expect(board.candidates.map((c) => [c.name, c.votes, c.isWinner])).toEqual([
      ['Patrick Troy Plutschak', 2688, true],
    ]);
    // Every contest in the fixture carrying a Winner=Y mark gets a matching positive magnitude.
    for (const tally of list) {
      const winners = tally.candidates.filter((c) => c.isWinner === true).length;
      expect(tally.magnitude, `${tally.contestName} ${tally.districtText ?? ''}`).toBe(
        winners > 0 ? winners : null,
      );
    }
    // A retention question is no contest, and the other write-ins line is no candidate.
    expect(list.some((t) => t.contestName === 'Judge Spec Appeal at Lg')).toBe(false);
    expect(list.some((t) => t.candidates.some((c) => /write-in/iu.test(c.name)))).toBe(false);
  });

  it('party labels are known to the party register, but for the ones reported', async () => {
    const list = await GENERAL.parse(repairBytes('GG22_AllPrecincts-cut.csv'), '2022-11-08');
    const register = parseYamlWith(
      readFileSync(join(dataDir(), 'parties.yaml'), 'utf8'),
      'parties.yaml',
      PartiesFileSchema,
    );
    const known = new Set(Object.keys(register.aliases));
    const labels = new Set(list.flatMap((t) => t.candidates.map((c) => c.partyText)));
    const unknown = [...labels].filter((label) => {
      const key = filingParty(label);
      return key !== null && !known.has(key);
    });
    // `WCP`, a party code of the file that the register does not name: reported, so noticed.
    expect(unknown.sort()).toEqual(['WCP']);
  });
});

/** The general part's file, as a contest row's source URL. */
const MAP_URL =
  'https://elections.maryland.gov/elections/archive/2022/election_data/GG22_AllPrecincts.csv';

/** An office of the city of Cumberland, written for this test: the saved contexts hold none. */
function cumberland(slug: string, title: string, officeTypeId: string) {
  return {
    slug,
    title,
    jurisdictionKey: 'census:193455',
    districtKey: 'tiger:place:2421325',
    officeTypeId,
    seats: 1,
    placeholder: false,
  };
}

/**
 * The statewide and local fixture contexts as one, with Cumberland's jurisdiction (stage 1's row),
 * and a mayor, a council and a U.S. Senate office written for the test.
 */
function mdContext(): ParseContext {
  const statewide = mdStatewideParseContext;
  const local = mdLocalParseContext;
  const keys = new Set(local.jurisdictions.map((j) => j.key));
  return {
    ...local,
    jurisdictions: [
      ...local.jurisdictions,
      ...statewide.jurisdictions.filter((j) => !keys.has(j.key)),
      { key: 'census:193455', kind: 'city', name: 'Cumberland city', parentKey: null },
    ],
    offices: [
      ...local.offices,
      ...statewide.offices,
      cumberland('md-cumberland-mayor-fixture', 'Cumberland city Mayor', 'mayor'),
      cumberland('md-cumberland-council-fixture', 'Cumberland city Council', 'city-council'),
      {
        slug: 'md-baltimore-city-mayor-fixture',
        title: 'Baltimore city Mayor',
        jurisdictionKey: 'census:208246',
        districtKey: 'tiger:place:2404000',
        officeTypeId: 'mayor',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'md-baltimore-comptroller-fixture',
        title: 'Baltimore city Comptroller',
        jurisdictionKey: 'census:208246',
        districtKey: 'tiger:place:2404000',
        officeTypeId: 'city-officer',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'md-fixture-us-senate',
        title: 'Fixture U.S. Senator from Maryland',
        jurisdictionKey: 'state:MD',
        districtKey: 'tiger:state:24',
        officeTypeId: 'us-senate',
        seats: 1,
        placeholder: false,
      },
    ],
    elections: [],
  };
}

/** One case per rule: the file's Office Name, Office District and county, and the slug it places. */
const CASES: readonly { rule: string; texts: [string, string, string | null]; slug: string }[] = [
  {
    rule: 'governor',
    texts: ['Governor / Lt. Governor', '', null],
    slug: 'md-governor-of-maryland',
  },
  { rule: 'comptroller', texts: ['Comptroller', '', null], slug: 'md-comptroller-of-maryland' },
  {
    rule: 'attorney-general',
    texts: ['Attorney General', '', null],
    slug: 'md-attorney-general-of-maryland',
  },
  { rule: 'us-senate', texts: ['U.S. Senator', '', null], slug: 'md-fixture-us-senate' },
  {
    rule: 'us-house',
    texts: ['U.S. Congress', '04', null],
    slug: 'md-maryland-u-s-representative-congressional-district-4',
  },
  {
    rule: 'state-senate',
    texts: ['State Senator', '40', 'Baltimore City'],
    slug: 'md-maryland-state-senate-district-40',
  },
  {
    rule: 'state-house',
    texts: ['House of Delegates', '02B', null],
    slug: 'md-maryland-state-legislative-subdistrict-2b',
  },
  {
    rule: 'circuit-court-judge',
    texts: ['Judge Circuit Court', 'Carroll County Circuit Court 05', 'Carroll County'],
    slug: 'md-judge-of-the-circuit-court-for-carroll-county',
  },
  {
    rule: 'orphans-court-judge',
    texts: ["Judge Orphans' Court", '', 'Carroll County'],
    slug: 'md-judge-of-the-orphans-court-for-carroll-county',
  },
  {
    rule: 'county-executive',
    texts: ['County Executive', '', "Prince George's County"],
    slug: 'md-prince-george-s-county-executive',
  },
  {
    rule: 'county-council-at-large',
    texts: ['County Council At Large', '', 'Frederick County'],
    slug: 'md-frederick-county-council-at-large',
  },
  {
    rule: 'county-council-president',
    texts: ['Pres County Council', '', 'Harford County'],
    slug: 'md-president-of-the-harford-county-council',
  },
  {
    rule: 'county-council',
    texts: ['County Council', '002', 'Montgomery County'],
    slug: 'md-montgomery-county-council-district-2',
  },
  {
    rule: 'county-commissioner-at-large',
    texts: ['County Commissioner At Large', '', 'Calvert County'],
    slug: 'md-calvert-county-board-of-county-commissioners-at-large',
  },
  {
    rule: 'county-commissioner-president',
    texts: ['Pres County Commission', '', "Saint Mary's County"],
    slug: 'md-president-of-the-st-mary-s-county-county-commissioners',
  },
  {
    rule: 'county-commissioner',
    texts: ['County Commissioner', '004', 'Charles County'],
    slug: 'md-charles-county-county-commissioners-district-4',
  },
  {
    rule: 'board-of-education-at-large',
    texts: ['Board of Ed at Large', '', 'Baltimore City'],
    slug: 'md-baltimore-city-public-schools-board-of-school-commissioners',
  },
  {
    rule: 'board-of-education',
    texts: ['Board of Education', 'C', 'Harford County'],
    slug: 'md-harford-county-public-schools-board-of-education-district-c',
  },
  {
    rule: 'sheriff',
    texts: ['Sheriff', '', 'Allegany County'],
    slug: 'md-sheriff-of-allegany-county',
  },
  {
    rule: 'states-attorney',
    texts: ["State's Attorney", '', 'Allegany County'],
    slug: 'md-state-s-attorney-for-allegany-county',
  },
  {
    rule: 'clerk-of-the-circuit-court',
    texts: ['Clerk Circuit Court', '', 'Harford County'],
    slug: 'md-clerk-of-the-circuit-court-for-harford-county',
  },
  {
    rule: 'register-of-wills',
    texts: ['Register of Wills', '', 'Allegany County'],
    slug: 'md-register-of-wills-for-allegany-county',
  },
  {
    rule: 'county-treasurer',
    texts: ['Treasurer', '', "Saint Mary's County"],
    slug: 'md-st-mary-s-county-treasurer',
  },
  {
    rule: 'municipal-mayor',
    texts: ['Mayor of Cumberland', '', 'Allegany County'],
    slug: 'md-cumberland-mayor-fixture',
  },
  {
    rule: 'municipal-council',
    texts: ['Cumberland Council', '', 'Allegany County'],
    slug: 'md-cumberland-council-fixture',
  },
  {
    rule: 'baltimore-mayor',
    texts: ['Mayor', '', 'Baltimore City'],
    slug: 'md-baltimore-city-mayor-fixture',
  },
  {
    rule: 'baltimore-council-president',
    texts: ['Pres City Council', '', 'Baltimore City'],
    slug: 'md-baltimore-city-city-council-president',
  },
  {
    rule: 'baltimore-council',
    texts: ['City Council', '001', 'Baltimore City'],
    slug: 'md-baltimore-city-city-council-member-district-1',
  },
  {
    rule: 'baltimore-comptroller',
    texts: ['City Comptroller', '', 'Baltimore City'],
    slug: 'md-baltimore-comptroller-fixture',
  },
];

describe('the Maryland results contest map', () => {
  it('keeps the published ballot outside the calendar window and refuses a different or ambiguous election', () => {
    const tally: ContestTally = {
      contestName: 'Governor / Lt. Governor',
      jurisdictionText: null,
      districtText: null,
      partyText: null,
      electionLabel: null,
      magnitude: null,
      candidates: [{ name: 'Example Candidate', partyText: null, votes: 5, writeIn: false }],
      writeInTotal: 0,
    };
    const ctx = { ...mdContext(), elections: [] };
    const inventory = { rules: [], units: [], offices: [] };
    const officeSlug = 'md-governor-of-maryland';
    expect(
      resolveResultContest('MD', tally, '2022-11-08', MAP_URL, ctx, GENERAL, inventory),
    ).toEqual({
      officeSlug,
      kind: 'general',
      party: null,
      electionKey: null,
    });
    const primary = { ...tally, partyText: 'Democratic' };
    const read = (context: ParseContext) =>
      resolveResultContest('MD', primary, '2022-07-19', MAP_URL, context, MD_SOURCES[1], inventory);
    expect(read(ctx)).toEqual({
      officeSlug,
      kind: 'primary',
      party: 'democratic',
      electionKey: null,
    });
    const race = {
      officeSlug,
      kind: 'primary' as const,
      party: 'democratic',
      date: '2022-07-19',
      key: 'first',
    };
    expect(read({ ...ctx, elections: [{ ...race, party: 'republican' }] })).toBeNull();
    expect(read({ ...ctx, elections: [race, { ...race, key: 'second' }] })).toBeNull();
    expect(read({ ...ctx, elections: [race] })?.electionKey).toBe('first');
  });

  it('contest names map to offices', () => {
    const ctx = mdContext();
    expect(CASES.map((c) => c.rule)).toEqual(MD_RESULTS_RULES.map((rule) => rule.id));
    for (const { rule, texts, slug } of CASES) {
      const [office, district, county] = texts;
      const tally: ContestTally = {
        contestName: office,
        jurisdictionText: county,
        districtText: district === '' ? null : district,
        partyText: null,
        electionLabel: 'General',
        magnitude: null,
        candidates: [{ name: 'Fixture Person', partyText: null, votes: 1, writeIn: false }],
        writeInTotal: 0,
      };
      const row = contestRow('MD', tally, '2022-11-08', MAP_URL);
      expect({ rule, slug: resolveOffice(row, ctx) }).toEqual({ rule, slug });
    }
  });

  it('resolves archived US Senate classes when two seats share the state', () => {
    const base = mdContext();
    const twoClassCtx = {
      ...base,
      offices: [
        ...base.offices.filter((o) => o.officeTypeId !== 'us-senate'),
        {
          slug: 'md-us-senator-class-1',
          title: 'U.S. Senator, Class 1',
          jurisdictionKey: 'state:MD',
          districtKey: 'tiger:state:24',
          officeTypeId: 'us-senate',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'md-us-senator-class-3',
          title: 'U.S. Senator, Class 3',
          jurisdictionKey: 'state:MD',
          districtKey: 'tiger:state:24',
          officeTypeId: 'us-senate',
          seats: 1,
          placeholder: false,
        },
      ],
      elections: [],
    };
    expect(
      resolveOffice(
        fixtureFilingRow({
          office_text: 'U.S. Senator',
          district_text: null,
          jurisdiction_text: null,
          election_date: '2024-11-05',
        }),
        twoClassCtx,
      ),
    ).toBe('md-us-senator-class-1');
    expect(
      resolveOffice(
        fixtureFilingRow({
          office_text: 'United States Senator',
          district_text: null,
          jurisdiction_text: null,
          election_date: '2022-11-08',
        }),
        twoClassCtx,
      ),
    ).toBe('md-us-senator-class-3');
  });

  it('a contest no rule places gets null', () => {
    const row = fixtureFilingRow({
      office_text: 'Judge Spec Appeal at Lg',
      district_text: null,
      jurisdiction_text: null,
    });
    expect(resolveOffice(row, mdContext())).toBeNull();
  });

  it('reads the file’s district codes', () => {
    expect(mdResultDistrictText('01A')).toBe('District 1A');
    expect(mdResultDistrictText('003')).toBe('District 3');
    expect(mdResultDistrictText('B')).toBe('District B');
    expect(mdResultDistrictText('Kent County Circuit Court 02')).toBe(
      'Kent County Circuit Court 02',
    );
    expect(mdResultDistrictText(null)).toBeNull();
  });

  it("the general part's tallies of the saved file are placed by the map", async () => {
    const { bytes } = await sample('GG22_AllPrecincts.csv');
    const list = await GENERAL.parse(bytes, '2022-11-08');
    const place = (name: string, jurisdiction: string | null) => {
      const found = list.find(
        (t) =>
          t.contestName === name && (jurisdiction === null || t.jurisdictionText === jurisdiction),
      );
      if (found === undefined) throw new Error(`no contest ${name}`);
      return resolveOffice(contestRow('MD', found, '2022-11-08', MAP_URL), mdContext());
    };
    expect(place('Governor / Lt. Governor', null)).toBe('md-governor-of-maryland');
    expect(place('Mayor of Cumberland', 'Allegany County')).toBe('md-cumberland-mayor-fixture');
  });

  it('places Baltimore City Mayor and expanded Maryland county/judicial title phrasings', () => {
    const ctx = mdContext();
    const resolve = (
      office_text: string,
      district_text: string | null,
      jurisdiction_text: string | null,
    ) =>
      resolveOffice(
        fixtureFilingRow({
          office_text,
          district_text,
          jurisdiction_text,
          election_date: '2024-11-05',
        }),
        ctx,
      );
    expect(resolve('Mayor', null, 'Baltimore City')).toBe('md-baltimore-city-mayor-fixture');
    expect(resolve('Mayor', null, 'Allegany County')).toBeNull();
    expect(
      resolve('Judge of the Circuit Court', 'Carroll County Circuit Court 05', 'Carroll County'),
    ).toBe('md-judge-of-the-circuit-court-for-carroll-county');
    expect(resolve('Clerk of the Circuit Court', null, 'Harford County')).toBe(
      'md-clerk-of-the-circuit-court-for-harford-county',
    );
    expect(resolve('Board of Education At-Large', null, 'Baltimore City')).toBe(
      'md-baltimore-city-public-schools-board-of-school-commissioners',
    );
    expect(resolve('County Council President', null, 'Harford County')).toBe(
      'md-president-of-the-harford-county-council',
    );
  });

  it('falls back to Official county-level general result pages when the statewide precinct CSV is not yet posted, and refuses Unofficial pages', async () => {
    const indexUrl = 'https://elections.maryland.gov/elections/2026/general_results/index.html';
    const frederickUrl =
      'https://elections.maryland.gov/elections/2026/general_results/gen_results_2026_by_county_11.html';
    const dataUrl = 'https://elections.maryland.gov/elections/2026/election_data/index.html';

    const officialIndexHtml = `<!doctype html><html><head><title>Official 2026 Gubernatorial General Election Results</title></head><body>
      <h1>Official 2026 Gubernatorial General Election Results</h1>
      <a href="gen_results_2026_by_county_11.html">Frederick County</a>
    </body></html>`;

    const officialFrederickHtml = `<!doctype html><html><head><title>Official 2026 Gubernatorial General Election Results for Frederick County</title></head><body>
      <h1>Official 2026 Gubernatorial General Election Results for Frederick County</h1>
      <h2>Clerk of the Circuit Court</h2>
      <h3>Vote for 1</h3>
      <div class="tableWrapper"><table class="table-banded">
        <thead><tr><th>Name</th><th>Party</th><th>Early Voting</th><th>Total</th><th>Percentage</th></tr></thead>
        <tbody>
          <tr><td><div>Morgan Ellis<img alt="Winner Selected" src="/img/check.gif"/></div></td><td>Democratic</td><td>12,000</td><td>64,510</td><td>56.10%</td></tr>
          <tr><td><div>Taylor Brooks</div></td><td>Republican</td><td>10,500</td><td>50,480</td><td>43.90%</td></tr>
          <tr><td><div><b>Totals</b></div></td><td></td><td>22,500</td><td>114,990</td><td>100.00%</td></tr>
        </tbody>
      </table></div>
      <h2>Register of Wills</h2>
      <h3>Vote for 1</h3>
      <div class="tableWrapper"><table class="table-banded">
        <thead><tr><th>Name</th><th>Party</th><th>Total</th><th>Percentage</th></tr></thead>
        <tbody>
          <tr><td><div>Jordan Patel<img alt="Winner Selected" src="/img/check.gif"/></div></td><td>Democratic</td><td>61,200</td><td>54.00%</td></tr>
          <tr><td><div>Casey Reed</div></td><td>Republican</td><td>52,100</td><td>46.00%</td></tr>
        </tbody>
      </table></div>
      <h2>Sheriff</h2>
      <h3>Vote for 1</h3>
      <div class="tableWrapper"><table class="table-banded">
        <thead><tr><th>Name</th><th>Party</th><th>Total</th><th>Percentage</th></tr></thead>
        <tbody>
          <tr><td><div>Avery Chen<img alt="Winner Selected" src="/img/check.gif"/></div></td><td>Democratic</td><td>67,164</td><td>59.31%</td></tr>
          <tr><td><div>Quinn Morales</div></td><td>Republican</td><td>45,900</td><td>40.53%</td></tr>
          <tr><td><div>Other Write-Ins</div></td><td></td><td>180</td><td>0.16%</td></tr>
        </tbody>
      </table></div>
      <h2>Judge, Appellate Court of Maryland At Large</h2>
      <h3>Riley Stone<br>Vote Yes or No<br>For continuance in office</h3>
      <div class="tableWrapper"><table class="table-banded">
        <thead><tr><th>Riley Stone</th><th>Total</th></tr></thead>
        <tbody><tr><td>Yes</td><td>70,000</td></tr></tbody>
      </table></div>
    </body></html>`;

    expect(isMdOfficialPage(officialIndexHtml)).toBe(true);
    expect(
      isMdOfficialPage(
        '<html><head><title>Unofficial 2026 Gubernatorial General Election Results</title></head><body><h1>Unofficial 2026 Results</h1></body></html>',
      ),
    ).toBe(false);
    expect(mdCountyResultLinks(officialIndexHtml, indexUrl, 2026)).toEqual([
      { countyCode: '11', countyName: 'Frederick County', url: frederickUrl },
    ]);

    // Unofficial county page must return zero tallies.
    const unofficialFrederickHtml = officialFrederickHtml.replaceAll('Official', 'Unofficial');
    expect(
      parseMdCountyResultsHtml(unofficialFrederickHtml, 'Frederick County', 'general'),
    ).toEqual([]);

    // Direct HTML parse of official Frederick County page yields Sheriff, Clerk, and Register of Wills (skipping retention).
    const parsedDirect = parseMdCountyResultsHtml(
      officialFrederickHtml,
      'Frederick County',
      'general',
    );
    expect(parsedDirect.map((t) => t.contestName)).toEqual([
      'Clerk of the Circuit Court',
      'Register of Wills',
      'Sheriff',
    ]);
    expect(find(parsedDirect, 'Sheriff')).toMatchObject({
      jurisdictionText: 'Frederick County',
      magnitude: 1,
      writeInTotal: 180,
    });
    expect(
      find(parsedDirect, 'Sheriff')
        .candidates.filter((c) => c.isWinner)
        .map((c) => c.name),
    ).toEqual(['Avery Chen']);
    expect(
      find(parsedDirect, 'Clerk of the Circuit Court')
        .candidates.filter((c) => c.isWinner)
        .map((c) => c.name),
    ).toEqual(['Morgan Ellis']);
    expect(
      find(parsedDirect, 'Register of Wills')
        .candidates.filter((c) => c.isWinner)
        .map((c) => c.name),
    ).toEqual(['Jordan Patel']);

    // End-to-end fetchDate fallback when data page has no GG26_AllPrecincts.csv link yet.
    const enc = (s: string) => new TextEncoder().encode(s);
    const { ctx } = scriptedRun((url) => {
      if (url === dataUrl) {
        return {
          kind: 'body',
          contentType: 'text/html',
          body: enc('<html><body>No CSV yet</body></html>'),
        };
      }
      if (url === indexUrl) {
        return { kind: 'body', contentType: 'text/html', body: enc(officialIndexHtml) };
      }
      if (url === frederickUrl) {
        return { kind: 'body', contentType: 'text/html', body: enc(officialFrederickHtml) };
      }
      return undefined;
    }, new Date('2026-12-28T12:00:00.000Z'));

    const stored = await GENERAL.fetchDate(ctx, '2026-11-03', null);
    expect(stored).not.toBeNull();
    expect(stored?.url).toBe(indexUrl);
    expect(mdResultsPageUrl(stored?.url ?? '', 'general')).toBe(indexUrl);
    const raw = stored ? await ctx.bucket.getBytes(stored.objectKey) : null;
    expect(raw).not.toBeNull();
    const tallies = raw ? await GENERAL.parse(raw, '2026-11-03') : [];
    expect(tallies.map((t) => [t.jurisdictionText, t.contestName])).toEqual([
      ['Frederick County', 'Clerk of the Circuit Court'],
      ['Frederick County', 'Register of Wills'],
      ['Frederick County', 'Sheriff'],
    ]);

    // When the fallback index page is Unofficial, fetchDate refuses it and throws no_precinct_file_link.
    const unofficialIndexHtml = officialIndexHtml.replaceAll('Official', 'Unofficial');
    const { ctx: unofficialCtx } = scriptedRun((url) => {
      if (url === dataUrl) {
        return {
          kind: 'body',
          contentType: 'text/html',
          body: enc('<html><body>No CSV yet</body></html>'),
        };
      }
      if (url === indexUrl) {
        return { kind: 'body', contentType: 'text/html', body: enc(unofficialIndexHtml) };
      }
      return undefined;
    }, new Date('2026-12-28T12:00:00.000Z'));
    await expect(GENERAL.fetchDate(unofficialCtx, '2026-11-03', null)).rejects.toThrow(
      /no_precinct_file_link/u,
    );
  });
});
