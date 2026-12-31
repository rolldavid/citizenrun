import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ParseContext } from '../../filings/types.ts';
import { loadSources } from '../../lib/data-files.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import type { InventoryResolveContext } from './contest.ts';
import { resolveResultContest } from './contest.ts';
import { STATE_RESULTS_SOURCES } from './index.ts';
import {
  OH_CANVASS_2023_DATE,
  OH_CANVASS_2025_DATE,
  OH_CANVASS_SOURCE_ID,
  OH_FIVE_COUNTY_ACTIVE_SOURCES,
  OH_FIVE_COUNTY_ELECTION_DATES,
  OH_FIVE_COUNTY_SOURCES,
  SOURCE_IDS,
  decideOhCanvassWinners,
  filterSuperseded2023CityContests,
  isInvalidWriteInLabel,
  isOh2023ExpiredContest,
  isOhCanvassPlaceholder,
  ohCountyCanvassResults,
  ohFiveCountyByStored,
  ohFiveCountyFileName,
  parseOhCanvassElectionwareLines,
  parseWilliamsPrecinctFixtureText,
  parseWilliamsPrecinctPages,
  resolveOhCountyCanvass,
  resolveWilliamsPrecinctUnit,
} from './oh-county-canvass.ts';
import type { ContestTally } from './types.ts';

function must<T>(value: T | undefined, label: string): T {
  expect(value, label).toBeDefined();
  if (value === undefined) throw new Error(`missing ${label}`);
  return value;
}

const FIXTURES_DIR = join(import.meta.dirname, '__fixtures__', 'oh-county-canvass');

async function loadFixtureLines(fileName: string): Promise<readonly string[]> {
  const { bytes } = await readSavedSample(join(FIXTURES_DIR, fileName));
  return Buffer.from(bytes).toString('utf8').split('\n');
}

async function loadFixtureText(fileName: string): Promise<string> {
  const { bytes } = await readSavedSample(join(FIXTURES_DIR, fileName));
  return Buffer.from(bytes).toString('utf8');
}

const INVENTORY_UNITS: InventoryResolveContext['units'] = [
  {
    key: 'census:390007',
    kind: 'county',
    name: 'Ashtabula County',
    folded: 'ashtabula county',
    countyGeoids: ['39007'],
    active: true,
  },
  {
    key: 'census:390025',
    kind: 'county',
    name: 'Clermont County',
    folded: 'clermont county',
    countyGeoids: ['39025'],
    active: true,
  },
  {
    key: 'census:390033',
    kind: 'county',
    name: 'Crawford County',
    folded: 'crawford county',
    countyGeoids: ['39033'],
    active: true,
  },
  {
    key: 'census:390171',
    kind: 'county',
    name: 'Williams County',
    folded: 'williams county',
    countyGeoids: ['39171'],
    active: true,
  },
  {
    key: 'census:390175',
    kind: 'county',
    name: 'Wyandot County',
    folded: 'wyandot county',
    countyGeoids: ['39175'],
    active: true,
  },
  // Cities and villages
  {
    key: 'census:391007',
    kind: 'city',
    name: 'Geneva city',
    folded: 'geneva city',
    countyGeoids: ['39007'],
    active: true,
  },
  {
    key: 'census:391008',
    kind: 'city',
    name: 'Geneva-on-the-Lake village',
    folded: 'geneva-on-the-lake village',
    countyGeoids: ['39007'],
    active: true,
  },
  {
    key: 'census:391025',
    kind: 'city',
    name: 'Milford city',
    folded: 'milford city',
    countyGeoids: ['39025'],
    active: true,
  },
  {
    key: 'census:391033',
    kind: 'city',
    name: 'Bucyrus city',
    folded: 'bucyrus city',
    countyGeoids: ['39033'],
    active: true,
  },
  {
    key: 'census:391171',
    kind: 'city',
    name: 'Bryan city',
    folded: 'bryan city',
    countyGeoids: ['39171'],
    active: true,
  },
  {
    key: 'census:391175',
    kind: 'city',
    name: 'Carey village',
    folded: 'carey village',
    countyGeoids: ['39175'],
    active: true,
  },
  // Namesake Jackson Township in THREE different counties (Clermont, Crawford, Wyandot)
  {
    key: 'census:392025',
    kind: 'township',
    name: 'Jackson township',
    folded: 'jackson township',
    countyGeoids: ['39025'],
    active: true,
  },
  {
    key: 'census:392033',
    kind: 'township',
    name: 'Jackson township',
    folded: 'jackson township',
    countyGeoids: ['39033'],
    active: true,
  },
  {
    key: 'census:392175',
    kind: 'township',
    name: 'Jackson township',
    folded: 'jackson township',
    countyGeoids: ['39175'],
    active: true,
  },
  // Brady Township in Williams County
  {
    key: 'census:392171',
    kind: 'township',
    name: 'Brady township',
    folded: 'brady township',
    countyGeoids: ['39171'],
    active: true,
  },
  // School districts
  {
    key: 'census:393025',
    kind: 'school_district',
    name: 'Milford Exempted Village School District',
    folded: 'milford exempted village school district',
    countyGeoids: ['39025'],
    active: true,
  },
  {
    key: 'census:393171',
    kind: 'school_district',
    name: 'Bryan City School District',
    folded: 'bryan city school district',
    countyGeoids: ['39171'],
    active: true,
  },
  {
    key: 'census:393175',
    kind: 'school_district',
    name: 'Upper Sandusky Exempted Village School District',
    folded: 'upper sandusky exempted village school district',
    countyGeoids: ['39033', '39175'],
    active: true,
  },
];

const PARSE_CONTEXT: ParseContext = {
  today: '2026-12-27',
  checkedAt: '2026-12-27T12:00:00Z',
  state: 'OH',
  jurisdictions: INVENTORY_UNITS.map((u) => ({
    key: u.key,
    kind: u.kind,
    name: u.name,
    parentKey: null,
  })),
  districts: [],
  offices: [
    {
      slug: 'oh-geneva-council',
      title: 'Geneva city Council, At Large',
      jurisdictionKey: 'census:391007',
      districtKey: 'census:391007',
      officeTypeId: 'city-council',
      seats: 7,
      placeholder: false,
    },
    {
      slug: 'oh-gotl-council',
      title: 'Geneva-on-the-Lake village Council',
      jurisdictionKey: 'census:391008',
      districtKey: 'census:391008',
      officeTypeId: 'city-council',
      seats: 6,
      placeholder: false,
    },
    {
      slug: 'oh-milford-council',
      title: 'Milford city Council, At Large',
      jurisdictionKey: 'census:391025',
      districtKey: 'census:391025',
      officeTypeId: 'city-council',
      seats: 7,
      placeholder: false,
    },
    {
      slug: 'oh-bucyrus-pres',
      title: 'Bucyrus city President of Council',
      jurisdictionKey: 'census:391033',
      districtKey: 'census:391033',
      officeTypeId: 'city-officer',
      seats: 1,
      placeholder: false,
    },
    {
      slug: 'oh-bucyrus-law',
      title: 'Bucyrus city Director of Law',
      jurisdictionKey: 'census:391033',
      districtKey: 'census:391033',
      officeTypeId: 'city-officer',
      seats: 1,
      placeholder: false,
    },
    {
      slug: 'oh-bryan-mayor',
      title: 'Bryan city Mayor',
      jurisdictionKey: 'census:391171',
      districtKey: 'census:391171',
      officeTypeId: 'mayor',
      seats: 1,
      placeholder: false,
    },
    {
      slug: 'oh-bryan-ward-1',
      title: 'Bryan city Council, Ward 1',
      jurisdictionKey: 'census:391171',
      districtKey: 'parent_fallback:census:391171:ward-1',
      officeTypeId: 'city-council',
      seats: 1,
      placeholder: false,
    },
    {
      slug: 'oh-carey-mayor',
      title: 'Carey village Mayor',
      jurisdictionKey: 'census:391175',
      districtKey: 'census:391175',
      officeTypeId: 'mayor',
      seats: 1,
      placeholder: false,
    },
    {
      slug: 'oh-clermont-jackson-twp',
      title: 'Jackson township Board of Trustees',
      jurisdictionKey: 'census:392025',
      districtKey: 'census:392025',
      officeTypeId: 'township-board',
      seats: 3,
      placeholder: false,
    },
    {
      slug: 'oh-crawford-jackson-twp',
      title: 'Jackson township Board of Trustees',
      jurisdictionKey: 'census:392033',
      districtKey: 'census:392033',
      officeTypeId: 'township-board',
      seats: 3,
      placeholder: false,
    },
    {
      slug: 'oh-wyandot-jackson-twp',
      title: 'Jackson township Board of Trustees',
      jurisdictionKey: 'census:392175',
      districtKey: 'census:392175',
      officeTypeId: 'township-board',
      seats: 3,
      placeholder: false,
    },
    {
      slug: 'oh-williams-brady-twp',
      title: 'Brady township Board of Trustees',
      jurisdictionKey: 'census:392171',
      districtKey: 'census:392171',
      officeTypeId: 'township-board',
      seats: 3,
      placeholder: false,
    },
    {
      slug: 'oh-milford-evsd-boe',
      title: 'Milford Exempted Village School District Board of Education',
      jurisdictionKey: 'census:393025',
      districtKey: 'census:393025',
      officeTypeId: 'school-board',
      seats: 5,
      placeholder: false,
    },
    {
      slug: 'oh-bryan-csd-boe',
      title: 'Bryan City School District Board of Education',
      jurisdictionKey: 'census:393171',
      districtKey: 'census:393171',
      officeTypeId: 'school-board',
      seats: 5,
      placeholder: false,
    },
    {
      slug: 'oh-upper-sandusky-evsd-boe',
      title: 'Upper Sandusky Exempted Village School District Board of Education',
      jurisdictionKey: 'census:393175',
      districtKey: 'census:393175',
      officeTypeId: 'school-board',
      seats: 5,
      placeholder: false,
    },
  ],
  elections: [],
  tracks: [],
  officeholders: [],
};

const INVENTORY: InventoryResolveContext = {
  rules: [],
  units: INVENTORY_UNITS,
  offices: [],
};

describe('oh-county-canvass registry and source registration', () => {
  it('registers all 5 Ohio counties across 2023 and 2025 with 8 active PDFs and 2 cleanly skipped entries', async () => {
    expect(SOURCE_IDS).toEqual([OH_CANVASS_SOURCE_ID]);
    expect(OH_FIVE_COUNTY_SOURCES).toHaveLength(10);
    expect(OH_FIVE_COUNTY_ACTIVE_SOURCES).toHaveLength(8);

    const wyandot2023 = OH_FIVE_COUNTY_SOURCES.find(
      (e) => e.slug === 'wyandot' && e.electionDate === OH_CANVASS_2023_DATE,
    );
    expect(wyandot2023?.skipReason).toBe('image_only_scan');

    const williams2023 = OH_FIVE_COUNTY_SOURCES.find(
      (e) => e.slug === 'williams' && e.electionDate === OH_CANVASS_2023_DATE,
    );
    expect(williams2023?.skipReason).toBe('not_published');
    expect(williams2023?.url).toBeNull();

    expect(ohCountyCanvassResults.countyScoped).toBe(true);
    expect(ohCountyCanvassResults.severalPerDate).toBe(true);
    expect(await ohCountyCanvassResults.listDates({} as never)).toEqual([
      ...OH_FIVE_COUNTY_ELECTION_DATES,
    ]);
    expect(ohCountyCanvassResults.expectedExportUrls?.(OH_CANVASS_2025_DATE)).toHaveLength(5);
    expect(ohCountyCanvassResults.expectedExportUrls?.(OH_CANVASS_2023_DATE)).toHaveLength(3);

    expect(STATE_RESULTS_SOURCES.OH?.map((s) => s.id)).toContain(OH_CANVASS_SOURCE_ID);

    const sourceEntry = (await loadSources()).find((s) => s.id === OH_CANVASS_SOURCE_ID);
    expect(sourceEntry).toMatchObject({
      state: 'OH',
      results_host: true,
      cadence: 'on_publication',
    });
  });

  it('builds FIPS-prefixed filenames and resolves stored exports by URL or object key', () => {
    const ashtabula2025 = must(
      OH_FIVE_COUNTY_SOURCES.find(
        (e) => e.slug === 'ashtabula' && e.electionDate === OH_CANVASS_2025_DATE,
      ),
      'ashtabula 2025 entry',
    );
    expect(ohFiveCountyFileName(ashtabula2025)).toBe('39007-ashtabula-2025-11-04.pdf');
    expect(
      ohFiveCountyByStored({
        url: 'https://example.invalid/custom.pdf',
        objectKey: 'datasets/oh-county-canvass-20251104/2026-12-27/39007-ashtabula-2025-11-04.pdf',
        date: OH_CANVASS_2025_DATE,
      })?.county,
    ).toBe('Ashtabula County');
  });
});

describe('oh-county-canvass real saved fixtures (all five counties)', () => {
  it('parses Ashtabula 2025 fixture reconciling Write-In Totals + Write-In: Invalid without double counting', async () => {
    const lines = await loadFixtureLines('ashtabula-2025-canvass-excerpt.txt');
    const parsed = parseOhCanvassElectionwareLines(lines, { county: 'Ashtabula County' });
    expect(parsed.official).toBe(true);
    expect(parsed.withheld).toEqual([]);
    expect(parsed.tallies.length).toBeGreaterThanOrEqual(8);

    const ward3 = parsed.tallies.find((t) => /Ashtabula Ward 3/iu.test(t.contestName));
    expect(ward3).toBeDefined();
    expect(ward3?.magnitude).toBe(1);
    expect(ward3?.candidates.find((c) => c.name === 'RoLesia R. Holman')?.votes).toBe(163);
    expect(ward3?.candidates.find((c) => c.name === 'Kristy Hosken')?.writeIn).toBe(true);
    expect(ward3?.candidates.find((c) => c.name === 'Kristy Hosken')?.votes).toBe(17);
    expect(ward3?.candidates.some((c) => /invalid/iu.test(c.name))).toBe(false);
    expect(ward3?.writeInTotal).toBe(6);

    const geneva = must(
      parsed.tallies.find((t) => /City of Geneva/iu.test(t.contestName)),
      'City of Geneva tally',
    );
    expect(geneva.magnitude).toBe(3);
    expect(decideOhCanvassWinners(geneva).winners.map((w) => w.name)).toEqual([
      'John Barbo',
      'William Baker',
      'Bradley MacMichael',
    ]);
  });

  it('parses Ashtabula 2023 fixture and catches Conneaut 2-year city council + UTE 12-31-25 contests', async () => {
    const lines2023 = await loadFixtureLines('ashtabula-2023-canvass-excerpt.txt');
    const parsed2023 = parseOhCanvassElectionwareLines(lines2023, { county: 'Ashtabula County' });
    expect(parsed2023.official).toBe(true);
    expect(parsed2023.withheld).toEqual([]);

    const lines2025 = await loadFixtureLines('ashtabula-2025-canvass-excerpt.txt');
    const parsed2025 = parseOhCanvassElectionwareLines(lines2025, { county: 'Ashtabula County' });
    const { superseded } = filterSuperseded2023CityContests(parsed2023.tallies, parsed2025.tallies);
    expect(
      superseded.some((t) => /President of Council CITY OF CONNEAUT/iu.test(t.contestName)),
    ).toBe(true);
    expect(superseded.some((t) => /UTE 12-31-25/iu.test(t.contestName))).toBe(true);
  });

  it('parses Clermont 2025 Group Detail fixture with multi-column headers and Write-In: (Invalid)', async () => {
    const lines = await loadFixtureLines('clermont-2025-canvass-excerpt.txt');
    const parsed = parseOhCanvassElectionwareLines(lines, { county: 'Clermont County' });
    expect(parsed.official).toBe(true);
    expect(parsed.withheld).toEqual([]);

    const loveland = must(
      parsed.tallies.find((t) => /City of Loveland/iu.test(t.contestName)),
      'City of Loveland tally',
    );
    expect(loveland.magnitude).toBe(4);
    expect(decideOhCanvassWinners(loveland).winners.map((w) => w.name)).toEqual([
      'John Hart',
      'Deidre Hazelbaker',
      'Kip Ping',
      'Adam Jeranek',
    ]);

    // No candidate named "(Invalid)" or "(invalid2)" ever leaks into tallies.
    for (const tally of parsed.tallies) {
      expect(tally.candidates.some((c) => /invalid/iu.test(c.name))).toBe(false);
    }
  });

  it('parses Crawford 2025 fixture and holds the real Upper Sandusky EVSD boundary tie', async () => {
    const lines = await loadFixtureLines('crawford-2025-canvass-excerpt.txt');
    const parsed = parseOhCanvassElectionwareLines(lines, { county: 'Crawford County' });
    expect(parsed.official).toBe(true);
    expect(parsed.withheld).toEqual([]);
    expect(parsed.skippedIssues).toBe(2);

    const upperSandusky = must(
      parsed.tallies.find(
        (t) =>
          /Upper Sandusky Exempted Village School District/iu.test(t.contestName) &&
          !/\bUTE\b/iu.test(t.contestName),
      ),
      'Upper Sandusky EVSD tally',
    );
    expect(upperSandusky.magnitude).toBe(3);
    const decision = decideOhCanvassWinners(upperSandusky);
    expect(decision.status).toBe('tie_held');
    expect(decision.winners.map((w) => w.name)).toEqual(['Elizabeth Richman', 'Lisa I. Thiel']);
    expect(decision.tiedAtCutoff).toEqual(['Amanda Rowlinson', 'J. Curtis Sebenoler']);
  });

  it('parses Williams 2025 Hart precinct canvass fixture with precinct-resolved places and (W) write-ins', async () => {
    const text = await loadFixtureText('williams-2025-precinct-canvass-excerpt.txt');
    const pages = parseWilliamsPrecinctFixtureText(text);
    const parsed = parseWilliamsPrecinctPages(pages, { county: 'Williams County' });
    expect(parsed.official).toBe(true);
    expect(parsed.withheld).toEqual([]);
    expect(parsed.tallies).toHaveLength(9);

    const blakeslee = must(
      parsed.tallies.find((t) => /Village of Blakeslee/iu.test(t.contestName)),
      'Village of Blakeslee tally',
    );
    expect(blakeslee.magnitude).toBe(4);
    expect(blakeslee.candidates.some((c) => /No Other Valid Petition/iu.test(c.name))).toBe(false);
    expect(decideOhCanvassWinners(blakeslee).winners).toHaveLength(3);

    const bryanMayor = must(
      parsed.tallies.find((t) => /For Mayor.*City of Bryan/iu.test(t.contestName)),
      'Bryan Mayor tally',
    );
    expect(decideOhCanvassWinners(bryanMayor).winners[0]?.name).toBe('Carrie M. Schlade');

    const edgertonLsd = must(
      parsed.tallies.find((t) => /Edgerton Local School District/iu.test(t.contestName)),
      'Edgerton LSD tally',
    );
    expect(edgertonLsd.magnitude).toBe(3);
    const edgertonWinners = decideOhCanvassWinners(edgertonLsd).winners;
    expect(edgertonWinners.map((w) => [w.name, w.writeIn])).toEqual([
      ['Nick Hug', false],
      ['Dawn Fitzcharles', true],
      ['Gary Plotts', true],
    ]);

    // Unrecognized precinct codes return null (never guessed).
    expect(resolveWilliamsPrecinctUnit('For Township Trustee', ['999 - UNKNOWN'])).toBeNull();
  });

  it('parses Wyandot 2025 fixture and filters No Valid Petition Filed placeholders', async () => {
    const lines = await loadFixtureLines('wyandot-2025-canvass-excerpt.txt');
    const parsed = parseOhCanvassElectionwareLines(lines, { county: 'Wyandot County' });
    expect(parsed.official).toBe(true);
    expect(parsed.withheld).toEqual([]);
    expect(parsed.skippedPlaceholders).toBeGreaterThanOrEqual(15);

    // Harpster Village (4x No Valid Petition Filed, 0 votes) produces no candidate tally.
    expect(parsed.tallies.some((t) => /Harpster Village/iu.test(t.contestName))).toBe(false);

    const careyMayor = must(
      parsed.tallies.find(
        (t) => /Carey Village/iu.test(t.contestName) && /Mayor/iu.test(t.contestName),
      ),
      'Carey Village Mayor tally',
    );
    expect(careyMayor.magnitude).toBe(1);
    expect(decideOhCanvassWinners(careyMayor).winners[0]?.name).toBe('Tyler Bame');
  });
});

describe('oh-county-canvass guards: certification, missing Vote-For, ties, cross-county bleed, 2023 repeat guard', () => {
  it('rejects unofficial and election-night reports and withholds missing Vote-For or arithmetic mismatches', () => {
    const unofficial = parseOhCanvassElectionwareLines(
      [
        'Summary Results Report UNOFFICIAL RESULTS',
        'For Mayor City of Bryan',
        'Vote For 1',
        'Jane Doe 100 100.00%',
        'Total Votes Cast 100 100.00%',
      ],
      { county: 'Williams County' },
    );
    expect(unofficial.official).toBe(false);
    expect(unofficial.tallies).toEqual([]);

    const missingVoteFor = parseOhCanvassElectionwareLines(
      [
        'Summary Results Report OFFICIAL RESULTS',
        '2025 General Election',
        'For Member of Council City of Bucyrus',
        'TOTAL VOTE %',
        'Jane Doe 120 60.00%',
        'John Roe 80 40.00%',
        'Total Votes Cast 200 100.00%',
      ],
      { county: 'Crawford County' },
    );
    expect(missingVoteFor.tallies).toEqual([]);
    expect(missingVoteFor.withheld).toHaveLength(1);
    expect(missingVoteFor.withheld[0]?.reason).toBe('missing_vote_for');

    const badMath = parseOhCanvassElectionwareLines(
      [
        'Summary Results Report OFFICIAL RESULTS',
        '2025 General Election',
        'For Mayor City of Bucyrus',
        'Vote For 1',
        'TOTAL VOTE %',
        'Jane Doe 120 60.00%',
        'John Roe 80 40.00%',
        'Total Votes Cast 250 100.00%',
      ],
      { county: 'Crawford County' },
    );
    expect(badMath.tallies).toEqual([]);
    expect(badMath.withheld[0]?.reason).toBe('arithmetic_mismatch');

    expect(isOhCanvassPlaceholder('No Valid Petition Filed')).toBe(true);
    expect(isOhCanvassPlaceholder('No Other Valid Petition Filed')).toBe(true);
    expect(isInvalidWriteInLabel('(Invalid)')).toBe(true);
    expect(isInvalidWriteInLabel('{Invalid}')).toBe(true);
    expect(isInvalidWriteInLabel('Not Valid')).toBe(true);
    expect(isInvalidWriteInLabel('Kristy Hosken')).toBe(false);
  });

  it('never guesses seat count in decideOhCanvassWinners when magnitude is null and holds ties cleanly', () => {
    const noMag: ContestTally = {
      contestName: 'For Member of Council City of Bucyrus',
      jurisdictionText: 'Crawford County',
      districtText: null,
      partyText: null,
      electionLabel: '2025 General Election',
      magnitude: null,
      candidates: [{ name: 'Alice Smith', partyText: null, votes: 500, writeIn: false }],
      writeInTotal: 0,
    };
    expect(decideOhCanvassWinners(noMag).status).toBe('missing_magnitude');
    expect(decideOhCanvassWinners(noMag).winners).toEqual([]);

    const exactTie: ContestTally = {
      ...noMag,
      magnitude: 1,
      candidates: [
        { name: 'Alice Smith', partyText: null, votes: 250, writeIn: false },
        { name: 'Bob Jones', partyText: null, votes: 250, writeIn: false },
      ],
    };
    const tieDecision = decideOhCanvassWinners(exactTie);
    expect(tieDecision.status).toBe('tie_held');
    expect(tieDecision.winners).toEqual([]);
    expect(tieDecision.tiedAtCutoff).toEqual(['Alice Smith', 'Bob Jones']);
  });

  it('strictly scopes placement to the reporting county with zero cross-county bleed', () => {
    const mkTally = (
      contestName: string,
      jurisdictionText: string,
      magnitude: number | null = 2,
    ): ContestTally => ({
      contestName,
      jurisdictionText,
      districtText: null,
      partyText: null,
      electionLabel: '2025 General Election',
      magnitude,
      candidates: [{ name: 'Jane Candidate', partyText: null, votes: 150, writeIn: false }],
      writeInTotal: 0,
    });

    // Namesake Jackson Township resolves strictly to the reporting county's Jackson Township!
    expect(
      resolveResultContest(
        'OH',
        mkTally('For Township Trustees Jackson Township', 'Clermont County'),
        OH_CANVASS_2025_DATE,
        'https://boe.clermontcountyohio.gov/2025GENSummayOfficialResults.pdf',
        PARSE_CONTEXT,
        ohCountyCanvassResults,
        INVENTORY,
      )?.officeSlug,
    ).toBe('oh-clermont-jackson-twp');

    expect(
      resolveResultContest(
        'OH',
        mkTally('For Township Trustees Jackson Township', 'Crawford County'),
        OH_CANVASS_2025_DATE,
        'https://crawfordcountyohioboe.gov/wp-content/uploads/Official-Summary-Report-11-4-2025.pdf',
        PARSE_CONTEXT,
        ohCountyCanvassResults,
        INVENTORY,
      )?.officeSlug,
    ).toBe('oh-crawford-jackson-twp');

    expect(
      resolveResultContest(
        'OH',
        mkTally('Township Trustees Jackson Township', 'Wyandot County'),
        OH_CANVASS_2025_DATE,
        'https://www.boe.ohio.gov/wyandot/c/elecres/20251104results.pdf',
        PARSE_CONTEXT,
        ohCountyCanvassResults,
        INVENTORY,
      )?.officeSlug,
    ).toBe('oh-wyandot-jackson-twp');

    // Out-of-county unit (Bryan City reported under Ashtabula County) MUST NOT bleed!
    expect(
      resolveOhCountyCanvass(
        mkTally('For Mayor - City of Bryan', 'Ashtabula County', 1),
        OH_CANVASS_2025_DATE,
        'https://www.boe.ohio.gov/ashtabula/c/elecres/20251104results.pdf',
        PARSE_CONTEXT,
        ohCountyCanvassResults,
        INVENTORY,
      ),
    ).toBeNull();

    // Missing magnitude is refused at resolution time too.
    expect(
      resolveOhCountyCanvass(
        mkTally('For Mayor - City of Bryan', 'Williams County', null),
        OH_CANVASS_2025_DATE,
        'https://www.williamscountyoh.gov/DocumentCenter/View/3378/Official-Canvass-Results-November-4-2025',
        PARSE_CONTEXT,
        ohCountyCanvassResults,
        INVENTORY,
      ),
    ).toBeNull();

    // Bare place-less heading (like Williams cumulative file without precincts) is held unmapped!
    expect(
      resolveOhCountyCanvass(
        mkTally('For Township Trustee', 'Williams County', 2),
        OH_CANVASS_2025_DATE,
        'https://www.williamscountyoh.gov/DocumentCenter/View/3377/Official-Cumulative-Results-November-4-2025',
        PARSE_CONTEXT,
        ohCountyCanvassResults,
        INVENTORY,
      ),
    ).toBeNull();

    // School boards, city officers, and Williams precinct-qualified wards resolve inside their county!
    expect(
      resolveOhCountyCanvass(
        mkTally('For Member of Board of Education Milford Exempted VSD', 'Clermont County', 3),
        OH_CANVASS_2025_DATE,
        'https://boe.clermontcountyohio.gov/2025GENSummayOfficialResults.pdf',
        PARSE_CONTEXT,
        ohCountyCanvassResults,
        INVENTORY,
      )?.officeSlug,
    ).toBe('oh-milford-evsd-boe');

    expect(
      resolveOhCountyCanvass(
        mkTally('For Member of Council (Ward 1) - City of Bryan', 'Williams County', 1),
        OH_CANVASS_2025_DATE,
        'https://www.williamscountyoh.gov/DocumentCenter/View/3378/Official-Canvass-Results-November-4-2025',
        PARSE_CONTEXT,
        ohCountyCanvassResults,
        INVENTORY,
      )?.officeSlug,
    ).toBe('oh-bryan-ward-1');

    // 2023 statutory 2-year President of Council is expired in 2026 and rejected.
    expect(isOh2023ExpiredContest('For President of Council City of Bucyrus', '2026-12-27')).toBe(
      true,
    );
    expect(
      resolveOhCountyCanvass(
        mkTally('For President of Council City of Bucyrus', 'Crawford County', 1),
        OH_CANVASS_2023_DATE,
        'https://crawfordcountyohioboe.gov/wp-content/uploads/Official-Summary-Report-11-7-2023.pdf',
        PARSE_CONTEXT,
        ohCountyCanvassResults,
        INVENTORY,
      ),
    ).toBeNull();
  });

  it('drops repeated 2023 two-year city council contests while keeping staggered 4-year councils and villages', () => {
    const mk = (contestName: string, magnitude: number): ContestTally => ({
      contestName,
      jurisdictionText: 'Ashtabula County',
      districtText: null,
      partyText: null,
      electionLabel: null,
      magnitude,
      candidates: [{ name: 'Alex Voter', partyText: null, votes: 100, writeIn: false }],
      writeInTotal: 0,
    });

    const t2023 = [
      mk('Council at Large CITY OF CONNEAUT', 2),
      mk('Council Ward 1 CONNEAUT WARD 1', 1),
      mk('Council at Large CITY OF GENEVA', 4),
      mk('Council Ward 1 ASHTABULA WARD 1', 1),
      mk('Council VILLAGE OF ANDOVER', 2),
    ];
    const t2025 = [
      mk('For Member of Council at Large City of Conneaut', 2),
      mk('For Member of Council Conneaut Ward 1', 1),
      mk('For Member of Council at Large City of Geneva', 3),
      mk('For Member of Council Ashtabula Ward 3', 1),
      mk('For Member of Council Village of Andover', 4),
    ];

    const { retained, superseded } = filterSuperseded2023CityContests(t2023, t2025);
    expect(superseded.map((t) => t.contestName)).toEqual([
      'Council at Large CITY OF CONNEAUT',
      'Council Ward 1 CONNEAUT WARD 1',
    ]);
    expect(retained.map((t) => t.contestName)).toEqual([
      'Council at Large CITY OF GENEVA',
      'Council Ward 1 ASHTABULA WARD 1',
      'Council VILLAGE OF ANDOVER',
    ]);
  });

  it('preserves office headings above precinct reporting headers and reconciles over/under vote residuals', () => {
    const lines = [
      'OFFICIAL RESULTS',
      '2025 General Election',
      'For Township Trustee Ashtabula Township',
      'Vote For 2',
      '1 precincts reported out of 1 total',
      'Number of Precincts 3',
      'Precincts Reporting 3',
      'Morgan Ellis 410',
      'Jordan Hayes 390',
      'Overvotes 4',
      'Undervotes 16',
      'Total Votes Cast 820',
    ];
    const parsed = parseOhCanvassElectionwareLines(lines, { county: 'Ashtabula County' });
    expect(parsed.official).toBe(true);
    expect(parsed.withheld).toEqual([]);
    expect(parsed.tallies).toHaveLength(1);
    expect(parsed.tallies[0]?.contestName).toBe('For Township Trustee Ashtabula Township');
    expect(parsed.tallies[0]?.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Jordan Hayes', 390],
      ['Morgan Ellis', 410],
    ]);
  });
});
