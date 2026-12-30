import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveOffice } from '../../filings/adapters/sc-ec/contest-map.ts';
import { scParseContext } from '../../filings/adapters/sc-ec/__fixtures__/zz-parse-context.fixtures.ts';
import { filingParty } from '../../filings/status-map.ts';
import { PartiesFileSchema, loadSources } from '../../lib/data-files.ts';
import { dataDir } from '../../lib/paths.ts';
import { parseYamlWith } from '../../lib/yaml.ts';
import { resolveOffice as resolveResultsOffice, scListRow } from './contest-maps/sc.ts';
import { contestRow, resolveResultContest } from './contest.ts';
import { carriesCertifiedLabel } from './history.ts';
import {
  SC_CERTIFIED_LABEL,
  SC_ELECTIONS,
  parseScDetailXml,
  parseScSummaryJson,
  scChoiceName,
  scResults,
  scSettingsUrl,
  scSiteUrl,
} from './sc.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally } from './types.ts';

const DIR = join(import.meta.dirname, '../../__fixtures__/state-results/sc');
const ZIP = 'detailxml-2022-11-08-cut.zip';
const EXPORT_URL = 'https://www.enr-scvotes.org/SC/115412/313728/reports/detailxml.zip';

function bytes(file: string): Uint8Array {
  return new Uint8Array(readFileSync(join(DIR, file)));
}

function contest(list: readonly ContestTally[], name: string): ContestTally {
  const found = list.find((t) => t.contestName === name);
  if (found === undefined) throw new Error(`no contest ${name}`);
  return found;
}

describe('sc-results parse', () => {
  it('parses the certified file', async () => {
    const list = await scResults.parse(bytes(ZIP), '2022-11-08');
    expect(list).toHaveLength(16);
    // Hand-checked against the fixture: each choice's totalVotes (joint Governor/Lt. Gov ticket split).
    const governor = contest(list, 'Governor and Lieutenant Governor');
    expect(governor).toMatchObject({
      jurisdictionText: null,
      magnitude: 1,
      writeInTotal: 1174,
      electionLabel: '2022 Statewide General Elections',
    });
    expect(governor.candidates.map((c) => [c.name, c.partyText, c.votes])).toEqual([
      ['Bruce Reeves', 'LIB', 20826],
      ['Henry McMaster', 'REP', 988501],
      ['Joe Cunningham', 'DEM', 692691],
    ]);
    const ltGovernor = contest(list, 'Lieutenant Governor');
    expect(ltGovernor).toMatchObject({
      jurisdictionText: null,
      magnitude: 1,
      writeInTotal: 1174,
      electionLabel: '2022 Statewide General Elections',
    });
    expect(ltGovernor.candidates.map((c) => [c.name, c.partyText, c.votes])).toEqual([
      ['Jessica Ethridge', 'LIB', 20826],
      ['Pamela Evette', 'REP', 988501],
      ['Tally Parham Casey', 'DEM', 692691],
    ]);
    const council = contest(list, 'Town Council Ware Shoals');
    expect(council.magnitude).toBe(3);
    expect(council.writeInTotal).toBe(13);
    expect(council.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Ali Babb', 72],
      ['Brandon White', 224],
      ['Brian Padgett', 106],
      ['George H Leagans', 213],
      ['Jimmy Palmer', 119],
      ['John Paul Alewine', 68],
      ['Keith Wright', 146],
      ['Kim Jensen', 162],
      ['Micheal Powell', 216],
    ]);
  });

  it('a name loses only its own party code', () => {
    expect(scChoiceName('REP Henry McMaster', 'REP')).toBe('Henry McMaster');
    expect(scChoiceName('Kim Jensen', 'NON')).toBe('Kim Jensen');
    expect(scChoiceName('DEM Jane Doe', 'REP')).toBe('DEM Jane Doe');
  });

  it('an unknown header fails', () => {
    const xml = new TextEncoder().encode('<?xml version="1.0"?><Results><Contest/></Results>');
    expect(() => parseScDetailXml(xml)).toThrow(ResultsFormatError);
    // A county site's file (no statewide turnout) is not this source's.
    const county = new TextEncoder().encode(
      '<?xml version="1.0"?><ElectionResult><Region>Greenville</Region></ElectionResult>',
    );
    expect(() => parseScDetailXml(county)).toThrow(ResultsFormatError);
  });

  it('party labels are known to the party register, but for the ones reported', async () => {
    const list = await scResults.parse(bytes(ZIP), '2022-11-08');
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
    // The site's straight-party contest names them `Alliance` and `United Citizens`; the register
    // has neither code: reported, so noticed.
    expect(unknown.sort()).toEqual(['ALN', 'UNC']);
  });
});

describe('sc-results fetch', () => {
  it('names each recorded election’s site and settings', async () => {
    expect(scSiteUrl('2022-11-08')).toBe('https://www.enr-scvotes.org/SC/115412/');
    expect(scSiteUrl('2022-06-14')).toBe('https://www.enr-scvotes.org/SC/114143/');
    expect(scSiteUrl('2026-11-03')).toBe('https://www.enr-scvotes.org/SC/127300/');
    expect(scSiteUrl('2026-06-09')).toBe('https://www.enr-scvotes.org/SC/126294/');
    expect(scSiteUrl('2022-07-04')).toBeNull();
    expect(scSettingsUrl(EXPORT_URL)).toBe(
      'https://www.enr-scvotes.org/SC/115412/313728/json/en/electionsettings.json',
    );
    expect(
      scSettingsUrl('https://www.enr-scvotes.org/SC/Abbeville/115413/313486/json/en/summary.json'),
    ).toBe('https://www.enr-scvotes.org/SC/Abbeville/115413/313486/json/en/electionsettings.json');
    expect(scResults.severalPerDate).toBe(true);
    expect(await scResults.listDates({} as never)).toEqual(Object.keys(SC_ELECTIONS).sort());
  });

  it('parses county child summary.json with party-prefix stripping and county jurisdiction', () => {
    const raw = Buffer.from(
      JSON.stringify([
        {
          C: 'Town Council  Ware Shoals',
          VF: '3',
          CH: ['NON Alex Sample', 'REP Blair Sample'],
          P: ['NON', 'REP'],
          V: [120, 145],
        },
        {
          C: 'County Council District 2 - REP',
          VF: '1',
          CH: ['REP Casey Sample'],
          P: ['REP'],
          V: [800],
        },
      ]),
    );
    const list = parseScSummaryJson(raw, 'Abbeville');
    expect(list).toEqual([
      {
        contestName: 'County Council District 2',
        jurisdictionText: 'Abbeville',
        districtText: null,
        partyText: 'REP',
        electionLabel: null,
        magnitude: 1,
        candidates: [{ name: 'Casey Sample', partyText: 'REP', votes: 800, writeIn: false }],
        writeInTotal: 0,
      },
      {
        contestName: 'Town Council Ware Shoals',
        jurisdictionText: 'Abbeville',
        districtText: null,
        partyText: null,
        electionLabel: null,
        magnitude: 3,
        candidates: [
          { name: 'Alex Sample', partyText: 'NON', votes: 120, writeIn: false },
          { name: 'Blair Sample', partyText: 'REP', votes: 145, writeIn: false },
        ],
        writeInTotal: 0,
      },
    ]);
  });

  it('extracts trailing primary party codes and collapses doubled spaces in contest names', () => {
    const xml = new TextEncoder().encode(
      '<?xml version="1.0"?>' +
        '<ElectionResult>' +
        '<ElectionName>2026 Statewide Primaries</ElectionName>' +
        '<Region>SC</Region>' +
        '<ElectionVoterTurnout totalVoters="1000" ballotsCast="500" voterTurnout="50.00" />' +
        '<Contest key="1" text="U.S.  Senate  - REP" voteFor="1" isQuestion="false">' +
        '<Choice key="1" text="REP Fixture Candidate A" party="REP" totalVotes="300" />' +
        '<Choice key="2" text="REP Fixture Candidate B" party="REP" totalVotes="200" />' +
        '</Contest>' +
        '<Contest key="2" text="State  House of Representatives, District  99 - DEM" voteFor="1" isQuestion="false">' +
        '<Choice key="3" text="DEM Fixture Candidate C" party="DEM" totalVotes="180" />' +
        '</Contest>' +
        '</ElectionResult>',
    );
    const list = parseScDetailXml(xml);
    expect(list.map((t) => [t.contestName, t.partyText])).toEqual([
      ['State House of Representatives, District 99', 'DEM'],
      ['U.S. Senate', 'REP'],
    ]);
    expect(list[1]?.candidates.map((c) => [c.name, c.partyText, c.votes])).toEqual([
      ['Fixture Candidate A', 'REP', 300],
      ['Fixture Candidate B', 'REP', 200],
    ]);
  });
});

describe('sc-results certified label', () => {
  it('the certified label sets certified for a past election', async () => {
    const entry = (await loadSources()).find((source) => source.id === 'sc-results');
    expect(entry?.certified_label).toBe(SC_CERTIFIED_LABEL);
    expect(scResults.certifiedLabel).toBe(entry?.certified_label);
    const stored = {
      date: '2022-11-08',
      objectKey: 'datasets/sc-results-20221108/2026-12-15/115412-detailxml.zip',
      url: EXPORT_URL,
      sha256: 'a'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2026-12-15T00:00:00.000Z',
    };
    expect(scResults.certifiedLabelUrl?.(stored)).toBe(scSettingsUrl(EXPORT_URL));
    // The settings' page header, as the site writes it inside a span.
    expect(
      carriesCertifiedLabel(bytes('electionsettings-2022-11-08.json'), SC_CERTIFIED_LABEL),
    ).toBe(true);
    expect(
      carriesCertifiedLabel(
        new TextEncoder().encode('"header": "Unofficial Results"'),
        SC_CERTIFIED_LABEL,
      ),
    ).toBe(false);
  });
});

describe('sc-results contest map', () => {
  it('contest names map to offices', () => {
    // The file's contest names, placed by the candidate list's contest map on its saved context.
    const cases: readonly [string, string | null][] = [
      ['U.S. Senate', 'sc-south-carolina-u-s-senator-class-2'],
      [
        'U.S.  House of Representatives, District  6',
        'sc-south-carolina-u-s-representative-congressional-district-6',
      ],
      ['Governor and Lieutenant Governor', 'sc-governor-of-south-carolina'],
      ['State  House of Representatives, District  2', 'sc-south-carolina-state-house-district-2'],
      ['Solicitor Circuit 13', 'sc-south-carolina-solicitor-13th-judicial-circuit'],
      ['Mayor Ware Shoals', null],
      ['STRAIGHT PARTY 1', null],
    ];
    for (const [name, slug] of cases) {
      const tally: ContestTally = {
        contestName: name,
        jurisdictionText: null,
        districtText: null,
        partyText: null,
        electionLabel: '2022 Statewide General Elections',
        magnitude: 1,
        candidates: [{ name: 'Fixture Person', partyText: null, votes: 1, writeIn: false }],
        writeInTotal: 0,
      };
      const row = contestRow('SC', tally, '2026-11-03', EXPORT_URL);
      expect({ name, slug: resolveOffice(row, scParseContext) }).toEqual({ name, slug });
    }
  });
});

describe('sc-results results contest map', () => {
  function tally(name: string, county: string | null = null): ContestTally {
    return {
      contestName: name,
      jurisdictionText: county,
      districtText: null,
      partyText: null,
      electionLabel: '2022 Statewide General Elections',
      magnitude: 1,
      candidates: [{ name: 'Fixture Person', partyText: null, votes: 1, writeIn: false }],
      writeInTotal: 0,
    };
  }

  it('reads a county a contest names, or the one county holding its votes, as the list’s county', () => {
    const row = (name: string, county: string | null = null) =>
      scListRow(contestRow('SC', tally(name, county), '2022-11-08', EXPORT_URL));
    expect(row('Greenville County School Board District 18')).toMatchObject({
      office_text: 'School Board District 18',
      jurisdiction_text: 'Greenville County',
    });
    expect(row('Board of Education District 5 Anderson County')).toMatchObject({
      office_text: 'Board of Education District 5',
      jurisdiction_text: 'Anderson County',
    });
    expect(row('Sheriff', 'Berkeley')).toMatchObject({
      office_text: 'Sheriff',
      jurisdiction_text: 'Berkeley County',
    });
    expect(row('State Senate, District 5')).toMatchObject({ jurisdiction_text: null });
  });

  it('places the statewide file’s contests on the stage offices', () => {
    const cases: readonly [string, string | null, string | null][] = [
      [
        'State House of Representatives, District 2',
        null,
        'sc-south-carolina-state-house-district-2',
      ],
      ['Solicitor, Circuit 13', null, 'sc-south-carolina-solicitor-13th-judicial-circuit'],
      ['Comptroller General', null, 'sc-south-carolina-comptroller-general'],
      // An archived general with no Senate election in the stage outputs: the class up in 2022.
      ['U.S. Senate', null, 'sc-south-carolina-u-s-senator-class-3'],
      ['Sheriff', 'Berkeley', 'sc-berkeley-county-sheriff'],
      [
        'Berkeley County Board of Education District 1',
        null,
        'sc-berkeley-county-school-district-board-of-education-district-1',
      ],
      // A special election to the rest of a term, and offices of no stage output.
      ['State Senate, District 20 (Unexpired Term)', null, null],
      ['President and Vice President', null, null],
      ['Rocky Creek Watershed Conservation District', null, null],
    ];
    for (const [name, county, slug] of cases) {
      const row = contestRow('SC', tally(name, county), '2022-11-08', EXPORT_URL);
      expect({ name, slug: resolveResultsOffice(row, scParseContext) }).toEqual({ name, slug });
    }
  });

  it('places a contest through the state’s results contest map as a general', () => {
    const placed = resolveResultContest(
      'SC',
      tally('State House of Representatives, District 2'),
      '2022-11-08',
      EXPORT_URL,
      scParseContext,
    );
    expect(placed).toMatchObject({
      officeSlug: 'sc-south-carolina-state-house-district-2',
      kind: 'general',
      party: null,
      electionKey: null,
    });
  });

  it('places Soil & Water conservation districts, municipal mayors/councils, and county/board title variants', () => {
    const extended = {
      ...scParseContext,
      jurisdictions: [
        ...scParseContext.jurisdictions,
        {
          key: 'census:45015sw',
          kind: 'special_district',
          name: 'Berkeley County Soil and Water Conservation District',
          parentKey: null,
        },
        { key: 'census:4574680', kind: 'city', name: 'Ware Shoals town', parentKey: null },
        { key: 'census:4514950', kind: 'city', name: 'Clemson city', parentKey: null },
        { key: 'census:4516000', kind: 'city', name: 'Columbia city', parentKey: null },
      ],
      offices: [
        ...scParseContext.offices,
        {
          slug: 'sc-berkeley-soil-water',
          title: 'Berkeley County Soil and Water Conservation District Commissioners',
          jurisdictionKey: 'census:45015sw',
          districtKey: 'county_approx:census:45015sw',
          officeTypeId: 'soil-water-conservation-board',
          seats: 2,
          placeholder: false,
        },
        {
          slug: 'sc-ware-shoals-mayor',
          title: 'Ware Shoals town Mayor',
          jurisdictionKey: 'census:4574680',
          districtKey: 'tiger:place:4574680',
          officeTypeId: 'mayor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'sc-ware-shoals-council',
          title: 'Ware Shoals town Municipal Council',
          jurisdictionKey: 'census:4574680',
          districtKey: 'tiger:place:4574680',
          officeTypeId: 'city-council',
          seats: 6,
          placeholder: false,
        },
        {
          slug: 'sc-clemson-council',
          title: 'Clemson city City Council',
          jurisdictionKey: 'census:4514950',
          districtKey: 'tiger:place:4514950',
          officeTypeId: 'city-council',
          seats: 6,
          placeholder: false,
        },
        {
          slug: 'sc-columbia-council-2',
          title: 'Columbia city City Council, District 2',
          jurisdictionKey: 'census:4516000',
          districtKey: 'parent_fallback:census:4516000:district-2',
          officeTypeId: 'city-council',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'sc-columbia-council-al',
          title: 'Columbia city City Council, At-Large',
          jurisdictionKey: 'census:4516000',
          districtKey: 'tiger:place:4516000',
          officeTypeId: 'city-council',
          seats: 2,
          placeholder: false,
        },
      ],
    };
    const place = (name: string, county: string | null = null) =>
      resolveResultsOffice(
        contestRow('SC', tally(name, county), '2022-11-08', EXPORT_URL),
        extended,
      );
    expect(place('Soil and Water District Commission', 'Berkeley')).toBe('sc-berkeley-soil-water');
    expect(place('Berkeley County Soil and Water Conservation District Commission')).toBe(
      'sc-berkeley-soil-water',
    );
    expect(place('Treasurer', 'Berkeley')).toBe('sc-berkeley-county-treasurer');
    expect(place('County Sheriff', 'Berkeley')).toBe('sc-berkeley-county-sheriff');
    expect(place('Berkeley County Board of Education Seat 1')).toBe(
      'sc-berkeley-county-school-district-board-of-education-district-1',
    );
    expect(place('State House of Representatives District 2')).toBe(
      'sc-south-carolina-state-house-district-2',
    );
    expect(place('Mayor Ware Shoals')).toBe('sc-ware-shoals-mayor');
    expect(place('Town Council Ware Shoals')).toBe('sc-ware-shoals-council');
    expect(place('City Council Clemson')).toBe('sc-clemson-council');
    expect(place('City Council District 2 Columbia')).toBe('sc-columbia-council-2');
    expect(place('City Council At-Large City of Columbia')).toBe('sc-columbia-council-al');
  });
});
