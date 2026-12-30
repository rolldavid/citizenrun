import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { repoRoot } from '../lib/paths.ts';
import type { AllowedFilingRow } from '@citizenrun/shared';
import type { ContestOffice, ParseContext } from '../filings/types.ts';
import { resolveOffice as resolveOhOffice } from '../sources/state-results/contest-maps/oh.ts';
import { parseOhCountyPdfLines } from '../sources/state-results/oh-county-results.ts';

type OfficeSpec = {
  readonly key: string;
  readonly title: string;
  readonly applies_to: {
    readonly unit_keys?: readonly string[];
    readonly exclude_unit_keys?: readonly string[];
  } | null;
};

type MunicipalTemplate = {
  readonly government_types: readonly {
    readonly key: string;
    readonly offices: readonly OfficeSpec[];
  }[];
};

function loadOhMunicipalOffices(): ReadonlyMap<string, OfficeSpec> {
  const raw = readFileSync(join(repoRoot(), 'data', 'templates', 'oh', 'municipal.yaml'), 'utf8');
  const parsed = parseYaml(raw) as MunicipalTemplate;
  const muni = parsed.government_types.find((g) => g.key === 'municipality');
  if (muni === undefined) throw new Error('municipality government_type missing');
  return new Map(muni.offices.map((o) => [o.key, o]));
}

describe('Ohio municipal officer exclusions and replacements', () => {
  const offices = loadOhMunicipalOffices();

  const excludedSet = (key: string): ReadonlySet<string> =>
    new Set(offices.get(key)?.applies_to?.exclude_unit_keys ?? []);

  it('keeps all six wrongly planned removals plus Hunting Valley clerk', () => {
    // Zanesville city (census:132501): auditor, treasurer, director of law all elected on ballot.
    expect(excludedSet('city-auditor').has('census:132501')).toBe(false);
    expect(excludedSet('city-treasurer').has('census:132501')).toBe(false);
    expect(excludedSet('city-director-of-law').has('census:132501')).toBe(false);
    // Stratton village (census:110760): clerk elected on 2023 ballot.
    expect(excludedSet('village-clerk').has('census:110760')).toBe(false);
    // East Liverpool city (census:209042): treasurer elected on 2025 ballot.
    expect(excludedSet('city-treasurer').has('census:209042')).toBe(false);
    // Delphos city (census:172284): council president elected on 2023 ballot.
    expect(excludedSet('city-council-president').has('census:172284')).toBe(false);
    // Hunting Valley village (census:172363): clerk elected on 2023 ballot.
    expect(excludedSet('village-clerk').has('census:172363')).toBe(false);
  });

  it('keeps held counties and explicit do-not-remove cities', () => {
    // Explicit do-not-remove posts (Hillsboro treasurer, Nelsonville/Jackson/Wellston law director, Van Wert treasurer).
    expect(excludedSet('city-treasurer').has('census:172456')).toBe(false);
    expect(excludedSet('city-director-of-law').has('census:132394')).toBe(false);
    expect(excludedSet('city-director-of-law').has('census:110758')).toBe(false);
    expect(excludedSet('city-director-of-law').has('census:209066')).toBe(false);
    expect(excludedSet('city-treasurer').has('census:194845')).toBe(false);
    // Held posts whose counties omit empty races (Stratton treasurer, Bluffton clerk/treasurer, Bradford clerk).
    expect(excludedSet('village-treasurer').has('census:110760')).toBe(false);
    expect(excludedSet('larger-village-clerk').has('census:132386')).toBe(false);
    expect(excludedSet('larger-village-treasurer').has('census:132386')).toBe(false);
    expect(excludedSet('village-clerk').has('census:172533')).toBe(false);
  });

  it('excludes strongly proven non-elected city and village posts', () => {
    // Darke County villages (e.g., Ansonia census:132423, Versailles census:172381): neither clerk nor treasurer on 2023 or 2025 ballots.
    expect(excludedSet('village-clerk').has('census:132423')).toBe(true);
    expect(excludedSet('village-treasurer').has('census:132423')).toBe(true);
    expect(excludedSet('larger-village-clerk').has('census:172381')).toBe(true);
    expect(excludedSet('larger-village-treasurer').has('census:172381')).toBe(true);
    // Ashtabula city (census:194856): auditor, treasurer, council president absent on both ballots.
    expect(excludedSet('city-auditor').has('census:194856')).toBe(true);
    expect(excludedSet('city-treasurer').has('census:194856')).toBe(true);
    expect(excludedSet('city-council-president').has('census:194856')).toBe(true);
  });

  it('replaces separate auditor and treasurer with one finance director in all 12 charter cities and Hunting Valley', () => {
    const expectedCities = [
      'census:110801', // Mansfield
      'census:132388', // Ashland
      'census:132418', // North Olmsted
      'census:132482', // Medina
      'census:132529', // Tallmadge
      'census:172356', // Brook Park
      'census:172625', // Barberton
      'census:172631', // Stow
      'census:172632', // Fairlawn
      'census:194850', // Elyria
      'census:209044', // Independence
      'census:209091', // Shelby
    ];
    const cityFd = offices.get('city-finance-director');
    expect(cityFd).toBeDefined();
    expect([...(cityFd?.applies_to?.unit_keys ?? [])].sort()).toEqual(expectedCities);
    for (const unitKey of expectedCities) {
      expect(excludedSet('city-auditor').has(unitKey), `auditor ${unitKey}`).toBe(true);
      expect(excludedSet('city-treasurer').has(unitKey), `treasurer ${unitKey}`).toBe(true);
    }

    const villageFd = offices.get('village-finance-director');
    expect(villageFd?.applies_to?.unit_keys).toEqual(['census:172363']);
    expect(excludedSet('village-treasurer').has('census:172363')).toBe(true);
    expect(excludedSet('village-clerk').has('census:172363')).toBe(false);
  });

  it('keeps one clerk office and drops only the duplicate treasurer for clerk-treasurer villages', () => {
    const smallVillages = [
      'census:172657', // Butlerville
      'census:172509', // Harbor View
      'census:110834', // Nevada
      'census:172659', // Pleasant Plain
      'census:172693', // Wharton
    ];
    for (const unitKey of smallVillages) {
      expect(excludedSet('village-clerk').has(unitKey), `clerk ${unitKey}`).toBe(false);
      expect(excludedSet('village-treasurer').has(unitKey), `treasurer ${unitKey}`).toBe(true);
    }
    const largerVillages = [
      'census:172321', // Carrollton
      'census:172510', // Ottawa Hills
    ];
    for (const unitKey of largerVillages) {
      expect(excludedSet('larger-village-clerk').has(unitKey), `clerk ${unitKey}`).toBe(false);
      expect(excludedSet('larger-village-treasurer').has(unitKey), `treasurer ${unitKey}`).toBe(
        true,
      );
    }
  });
});

describe('Ohio contest map finance director and clerk-treasurer resolution', () => {
  const offices: readonly ContestOffice[] = [
    {
      slug: 'oh-ashland-city-director-of-finance',
      officeTypeId: 'city-officer',
      title: 'Ashland city Director of Finance',
      jurisdictionKey: 'census:132388',
      districtKey: 'tiger:place:3902568',
      seats: 1,
      placeholder: false,
    },
    {
      slug: 'oh-shelby-city-director-of-finance',
      officeTypeId: 'city-officer',
      title: 'Shelby city Director of Finance',
      jurisdictionKey: 'census:209091',
      districtKey: 'tiger:place:3972102',
      seats: 1,
      placeholder: false,
    },
    {
      slug: 'oh-nevada-village-clerk',
      officeTypeId: 'city-officer',
      title: 'Nevada village Clerk',
      jurisdictionKey: 'census:110834',
      districtKey: 'tiger:place:3953970',
      seats: 1,
      placeholder: false,
    },
  ];
  const parse: ParseContext = {
    state: 'OH',
    today: '2026-12-30',
    checkedAt: '2026-12-30T00:00:00.000Z',
    districts: [],
    offices,
    elections: [],
    tracks: [],
    officeholders: [],
    jurisdictions: [
      { key: 'census:132388', kind: 'city', name: 'Ashland city', parentKey: null },
      { key: 'census:209091', kind: 'city', name: 'Shelby city', parentKey: null },
      { key: 'census:110834', kind: 'city', name: 'Nevada village', parentKey: null },
    ],
  };

  const makeRow = (officeText: string): AllowedFilingRow => ({
    office_text: officeText,
    district_text: null,
    jurisdiction_text: null,
    party: null,
    name: 'Alex Fixture',
    first_name: null,
    middle_name: null,
    last_name: null,
    suffix: null,
    status: 'filed',
    election_date: '2025-11-04',
    filed_on: null,
    source_url: 'https://example.oh.gov/results.pdf',
  });

  it('resolves Director of Finance and Clerk/Treasurer ballot titles', () => {
    expect(resolveOhOffice(makeRow('Director of Finance, City of Ashland'), parse)).toBe(
      'oh-ashland-city-director-of-finance',
    );
    expect(
      resolveOhOffice(makeRow('For Director of Finance and Public Record City of Shelby'), parse),
    ).toBe('oh-shelby-city-director-of-finance');
    expect(resolveOhOffice(makeRow('Clerk/Treasurer Nevada Village'), parse)).toBe(
      'oh-nevada-village-clerk',
    );
  });
});

describe('Ohio county PDF residual vote handling', () => {
  it('accepts printed totals that include overvotes and undervotes and skips precinct header lines', () => {
    const lines = [
      'OFFICIAL ELECTION RESULTS',
      'November 4, 2025',
      'City of Ashland Director of Finance',
      'Vote For 1',
      'Number of Precincts 12',
      'Precincts Reporting 12',
      'Alex Fixture 1,200 60.0%',
      'Jordan Sample 800 40.0%',
      'Over Votes 5',
      'Under Votes 95',
      'Total 2,100',
    ];

    const parsed = parseOhCountyPdfLines(lines, { county: 'Ashland County' });
    expect(parsed.failedTotalCheck).toBe(0);
    expect(parsed.tallies).toHaveLength(1);
    expect(parsed.tallies[0]?.contestName).toBe('City of Ashland Director of Finance');
    expect(parsed.tallies[0]?.candidates.map((c) => [c.name, c.votes])).toEqual([
      ['Alex Fixture', 1200],
      ['Jordan Sample', 800],
    ]);
  });
});
