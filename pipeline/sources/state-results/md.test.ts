import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { mdLocalParseContext } from '../../filings/adapters/md-sbe-local/__fixtures__/zz-parse-context.fixtures.ts';
import { mdStatewideParseContext } from '../../filings/adapters/md-sbe-statewide/__fixtures__/zz-parse-context.fixtures.ts';
import { filingParty } from '../../filings/status-map.ts';
import type { ParseContext } from '../../filings/types.ts';
import { PartiesFileSchema, loadSources } from '../../lib/data-files.ts';
import { dataDir } from '../../lib/paths.ts';
import { parseYamlWith } from '../../lib/yaml.ts';
import { fixtureFilingRow } from '../../testing/filings.ts';
import { MD_RESULTS_RULES, mdResultDistrictText, resolveOffice } from './contest-maps/md.ts';
import { contestRow } from './contest.ts';
import { carriesCertifiedLabel } from './history.ts';
import {
  MD_CERTIFIED_LABEL,
  MD_RESULTS_COLUMNS,
  allPrecinctsCsvUrl,
  isMdGeneral,
  mdArchiveUrl,
  mdDataPageUrl,
  mdResults,
  parseMdText,
} from './md.ts';
import { decodeText } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally } from './types.ts';

const DIR = join(import.meta.dirname, '../../__fixtures__/state-results/md');
const CSV = 'GG22_AllPrecincts-cut.csv';
const CSV_URL =
  'https://elections.maryland.gov/elections/archive/2022/election_data/GG22_AllPrecincts.csv';

function bytes(file: string): Uint8Array {
  return new Uint8Array(readFileSync(join(DIR, file)));
}

function contest(list: readonly ContestTally[], name: string, district: string | null) {
  const found = list.filter((t) => t.contestName === name && t.districtText === district);
  if (found.length !== 1) throw new Error(`not one contest ${name} ${String(district)}`);
  return found[0] as ContestTally;
}

describe('md-results parse', () => {
  it('parses the certified file', async () => {
    const list = await mdResults.parse(bytes(CSV), '2022-11-08');
    // Kent County's 15 contests less its retention question, and Caroline County's two parts:
    // House of Delegates 36 joins Kent's, 37B and the board seat stand alone.
    expect(list).toHaveLength(16);
    // Hand-summed from the fixture: every voting method's column of each precinct row.
    const sheriff = contest(list, 'Sheriff', null);
    expect(sheriff).toMatchObject({
      jurisdictionText: 'Kent County',
      electionLabel: 'General',
      magnitude: null,
      writeInTotal: 143,
    });
    expect(sheriff.candidates.map((c) => [c.name, c.partyText, c.votes, c.writeIn])).toEqual([
      ['Dennis W. Hickman, Jr.', 'REP', 6131, false],
    ]);
    const delegates = contest(list, 'House of Delegates', '36');
    expect(delegates.jurisdictionText).toBeNull();
    expect(delegates.writeInTotal).toBe(522 + 141);
    expect(delegates.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Jay A. Jacobs', 5939 + 3032],
      ['Jeff Ghrist', 5167 + 3200],
      ['Steve Arentz', 5017 + 3024],
    ]);
    const board = contest(list, 'Board of Education', '003');
    expect(board.jurisdictionText).toBe('Caroline County');
    expect(board.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Patrick Troy Plutschak', 2688],
    ]);
  });

  it('a retention question is no contest', async () => {
    const list = await mdResults.parse(bytes(CSV), '2022-11-08');
    expect(list.some((t) => t.contestName === 'Judge Spec Appeal at Lg')).toBe(false);
  });

  it('the file’s other write-ins line is no candidate', async () => {
    const list = await mdResults.parse(bytes(CSV), '2022-11-08');
    expect(list.some((t) => t.candidates.some((c) => /write-in/iu.test(c.name)))).toBe(false);
  });

  it('an unknown header fails', () => {
    const text = decodeText(bytes(CSV)).replace('"Office Name"', '"Contest"');
    expect(() => parseMdText(text)).toThrow(ResultsFormatError);
  });

  it('the header is the saved file’s', () => {
    const [header] = decodeText(bytes(CSV)).split(/\r?\n/u);
    expect(header?.split('","').map((cell) => cell.replaceAll('"', '').trim())).toEqual(
      MD_RESULTS_COLUMNS,
    );
  });

  it('party labels are known to the party register, but for the ones reported', async () => {
    const list = await mdResults.parse(bytes(CSV), '2022-11-08');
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

describe('md-results fetch', () => {
  it('finds the all-precinct general file on the data page', () => {
    const page = mdDataPageUrl('2022-11-08');
    expect(page).toBe(
      'https://elections.maryland.gov/elections/archive/2022/election_data/index.html',
    );
    expect(allPrecinctsCsvUrl(decodeText(bytes('election-data-2022-cut.html')), page)).toBe(
      CSV_URL,
    );
    expect(allPrecinctsCsvUrl('<html><body><a href="x.csv">General</a></body></html>', page)).toBe(
      null,
    );
  });

  it('reads the November generals only, with no request for another date', async () => {
    expect(isMdGeneral('2022-11-08')).toBe(true);
    expect(isMdGeneral('2024-11-05')).toBe(true);
    expect(isMdGeneral('2022-07-19')).toBe(false);
    expect(isMdGeneral('2023-11-07')).toBe(false);
    const requests: string[] = [];
    const ctx = {
      fetcher: {
        fetch: (req: { url: string }) => {
          requests.push(req.url);
          return Promise.reject(new Error('no request expected'));
        },
      },
    } as unknown as Parameters<typeof mdResults.fetchDate>[0];
    await expect(mdResults.fetchDate(ctx, '2022-07-19', null)).resolves.toBeNull();
    expect(requests).toEqual([]);
  });
});

describe('md-results certified label', () => {
  it('the certified label sets certified for a past election', async () => {
    const entry = (await loadSources()).find((source) => source.id === 'md-results');
    expect(entry?.certified_label).toBe(MD_CERTIFIED_LABEL);
    expect(mdResults.certifiedLabel).toBe(entry?.certified_label);
    // The label is the archive page's link to the canvass, read where the export is stored.
    const stored = {
      date: '2022-11-08',
      objectKey: 'datasets/md-results-20221108/2026-12-15/GG22_AllPrecincts.csv',
      url: CSV_URL,
      sha256: 'a'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2026-12-15T00:00:00.000Z',
    };
    expect(mdResults.certifiedLabelUrl?.(stored)).toBe(mdArchiveUrl('2022-11-08'));
    expect(carriesCertifiedLabel(bytes('archive-2022-cut.html'), MD_CERTIFIED_LABEL)).toBe(true);
    expect(carriesCertifiedLabel(bytes(CSV), MD_CERTIFIED_LABEL)).toBe(false);
  });
});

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
];

describe('md-results contest map', () => {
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
      const row = contestRow('MD', tally, '2022-11-08', CSV_URL);
      expect({ rule, slug: resolveOffice(row, ctx) }).toEqual({ rule, slug });
    }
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
});
