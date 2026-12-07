import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { parseTableAdapterConfig } from './config.ts';
import type { TableAdapterConfig } from './config.ts';
import { districtLabelOf, resolveTableOffice, templateOfficeKey } from './contest.ts';
import { zzParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';

function fixtureConfig(name: string): TableAdapterConfig {
  return parseTableAdapterConfig(
    readFileSync(join(import.meta.dirname, '__fixtures__', name), 'utf8'),
    name,
  );
}

const COUNTY = fixtureConfig('zz-fixture-county.yaml');
const STATE = fixtureConfig('zz-fixture-state.yaml');

function row(
  office: string,
  district: string | null,
  jurisdiction: string | null,
  electionDate: string,
): AllowedFilingRow {
  return {
    name: 'Fixture Person',
    first_name: 'Fixture',
    middle_name: null,
    last_name: 'Person',
    suffix: null,
    office_text: office,
    district_text: district,
    jurisdiction_text: jurisdiction,
    party: null,
    filed_on: null,
    status: 'filed',
    election_date: electionDate,
    source_url: 'https://elections.example.test/fixture-list',
  };
}

// The office texts of the two fixture lists as they write them, with each one's key and office.
const CASES: readonly {
  config: TableAdapterConfig;
  office: string;
  district: string | null;
  jurisdiction: string | null;
  date: string;
  key: string | null;
  slug: string | null;
}[] = [
  {
    config: COUNTY,
    office: 'Board of County Commissioners',
    district: 'District 1',
    jurisdiction: null,
    date: '2027-11-02',
    key: 'county-commission',
    slug: 'zz-fixture-county-commissioner-district-1',
  },
  {
    config: COUNTY,
    office: 'Board of County Commissioners',
    district: 'District 2',
    jurisdiction: null,
    date: '2027-11-02',
    key: 'county-commission',
    slug: 'zz-fixture-county-commissioner-district-2',
  },
  {
    config: COUNTY,
    office: 'Sheriff',
    district: null,
    jurisdiction: null,
    date: '2027-11-02',
    key: 'sheriff',
    slug: 'zz-fixture-county-sheriff',
  },
  {
    config: COUNTY,
    office: 'Board of Education',
    district: 'At-Large',
    jurisdiction: null,
    date: '2027-11-02',
    key: 'school-board',
    slug: 'zz-fixture-county-board-of-education',
  },
  {
    // Two offices of the type; only the register of deeds has an election on the date.
    config: COUNTY,
    office: 'Register of Deeds',
    district: null,
    jurisdiction: null,
    date: '2027-11-02',
    key: 'county-row-other',
    slug: 'zz-fixture-county-register-of-deeds',
  },
  {
    config: COUNTY,
    office: 'City of Testville City Council',
    district: 'Ward 3',
    jurisdiction: null,
    date: '2027-11-02',
    key: 'city-council',
    slug: 'zz-testville-city-council-ward-3',
  },
  {
    config: COUNTY,
    office: 'Soil and Water Supervisor',
    district: null,
    jurisdiction: null,
    date: '2027-11-02',
    key: null,
    slug: null,
  },
  {
    config: STATE,
    office: 'STATE SENATE',
    district: 'DISTRICT 12',
    jurisdiction: null,
    date: '2027-05-04',
    key: 'state-senate',
    slug: 'zz-state-senate-district-12',
  },
  {
    config: STATE,
    office: 'STATE HOUSE OF REPRESENTATIVES',
    district: 'DISTRICT 7',
    jurisdiction: null,
    date: '2027-05-04',
    key: 'state-house',
    slug: 'zz-state-house-district-7',
  },
  {
    config: STATE,
    office: 'COUNTY COMMISSIONER',
    district: 'DISTRICT 3',
    jurisdiction: 'FIXTURE',
    date: '2027-05-04',
    key: 'county-commission',
    slug: 'zz-fixture-county-commissioner-district-3',
  },
  {
    config: STATE,
    office: 'US HOUSE',
    district: 'DISTRICT 2',
    jurisdiction: null,
    date: '2027-05-04',
    key: 'us-house',
    slug: 'zz-us-house-district-2',
  },
  {
    config: STATE,
    office: 'LIEUTENANT GOVERNOR',
    district: null,
    jurisdiction: null,
    date: '2027-05-04',
    key: null,
    slug: null,
  },
];

describe('the configured contest rules', () => {
  it("each rule's fixture case gives its expected key", () => {
    for (const config of [COUNTY, STATE]) {
      for (const rule of config.contest_rules) {
        expect(
          templateOfficeKey(config.contest_rules, rule.case.office_text, rule.case.district_text),
          rule.id,
        ).toBe(rule.case.office_key);
      }
    }
  });

  it('each fixture office text gives its expected key and office', () => {
    for (const item of CASES) {
      const where = `${item.office} ${item.district ?? ''}`;
      expect(templateOfficeKey(item.config.contest_rules, item.office, item.district), where).toBe(
        item.key,
      );
      expect(
        resolveTableOffice(
          item.config,
          row(item.office, item.district, item.jurisdiction, item.date),
          zzParseContext,
        ),
        where,
      ).toBe(item.slug);
    }
  });

  it('places nothing when the jurisdiction or district is not one office', () => {
    // A district number no commission seat has.
    expect(
      resolveTableOffice(
        COUNTY,
        row('Board of County Commissioners', 'District 9', null, '2027-11-02'),
        zzParseContext,
      ),
    ).toBeNull();
    // A place the state does not have.
    expect(
      resolveTableOffice(
        STATE,
        row('COUNTY COMMISSIONER', 'DISTRICT 3', 'NOWHERE', '2027-05-04'),
        zzParseContext,
      ),
    ).toBeNull();
    // The row names no place for a rule that needs one.
    expect(
      resolveTableOffice(
        STATE,
        row('COUNTY COMMISSIONER', 'DISTRICT 3', null, '2027-05-04'),
        zzParseContext,
      ),
    ).toBeNull();
    // The other county has its own district 3.
    expect(
      resolveTableOffice(
        STATE,
        row('COUNTY COMMISSIONER', 'DISTRICT 3', 'Other', '2027-05-04'),
        zzParseContext,
      ),
    ).toBe('zz-other-county-commissioner-district-3');
    // A rule's district pattern that the district text does not match places nothing.
    expect(templateOfficeKey(STATE.contest_rules, 'STATE SENATE', 'AT LARGE')).toBeNull();
  });

  it('reads the district label from the office text when the list has no district column', () => {
    const rules = [
      {
        id: 'commission',
        office_text: String.raw`^fixture county commissioner (?<district>district \d+)$`,
        office_key: 'county-commission',
        jurisdiction: 'list' as const,
        case: {
          office_text: 'Fixture County Commissioner District 2',
          district_text: null,
          office_key: 'county-commission',
        },
      },
    ];
    expect(districtLabelOf(rules, 'Fixture County Commissioner  District 2')).toBe('District 2');
    expect(districtLabelOf(rules, 'Sheriff')).toBeNull();
    expect(
      resolveTableOffice(
        { contest_rules: rules, jurisdiction_key: 'census:000001' },
        row('Fixture County Commissioner District 2', 'District 2', null, '2027-11-02'),
        zzParseContext,
      ),
    ).toBe('zz-fixture-county-commissioner-district-2');
  });
});
