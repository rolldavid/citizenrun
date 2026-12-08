import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestOffice, ParseContext } from '../../types.ts';
import { parseTnLists } from './adapter.ts';
import { TN_OFFICE_RULES, resolveOffice } from './contest-map.ts';

const LIST = readFileSync(join(import.meta.dirname, '__fixtures__', 'tn-sos-2026-10-22.csv'));

function office(
  slug: string,
  officeTypeId: string,
  districtKey: string,
  placeholder = false,
): ContestOffice {
  return {
    slug,
    title: slug,
    jurisdictionKey: 'state:TN',
    districtKey,
    officeTypeId,
    seats: 1,
    placeholder,
  };
}

/** One office of each rule's type, worked by hand: the keys are Tennessee's FIPS 47 and the district. */
const context: ParseContext = {
  state: 'TN',
  today: '2026-12-06',
  checkedAt: '2026-12-06T00:00:00.000Z',
  jurisdictions: [{ key: 'state:TN', kind: 'state', name: 'Tennessee', parentKey: null }],
  districts: [],
  offices: [
    office('fixture-governor', 'governor', 'tiger:state:47'),
    office('fixture-us-senate', 'us-senate', 'tiger:state:47'),
    office('fixture-us-house-7', 'us-house', 'tiger:cd:4707'),
    office('fixture-state-senate-12', 'state-senate', 'tiger:sldu:47012'),
    office('fixture-state-house-99', 'state-house', 'tiger:sldl:47099'),
    office('fixture-state-house-99-placeholder', 'state-house', 'tiger:sldl:47099', true),
  ],
  elections: [],
  tracks: [],
  officeholders: [],
};

/** A row of the saved list with the office and district text replaced. */
function row(officeText: string, districtText: string | null): AllowedFilingRow {
  const first = parseTnLists(LIST, {
    ...context,
    elections: [
      {
        key: 'fixture-governor|2026-11-03|general|',
        officeSlug: 'fixture-governor',
        date: '2026-11-03',
        kind: 'general',
        party: null,
      },
    ],
  }).rows[0];
  if (first === undefined) {
    throw new Error('the fixture has no rows');
  }
  return { ...first.row, office_text: officeText, district_text: districtText };
}

const CASES: readonly {
  readonly rule: string;
  readonly office: string;
  readonly district: string | null;
  readonly slug: string;
}[] = [
  { rule: 'governor', office: 'Governor', district: null, slug: 'fixture-governor' },
  {
    rule: 'us-senate',
    office: 'United States Senate',
    district: null,
    slug: 'fixture-us-senate',
  },
  {
    rule: 'us-house',
    office: 'United States House of Representatives District 7',
    district: 'District 7',
    slug: 'fixture-us-house-7',
  },
  {
    rule: 'state-senate',
    office: 'Tennessee Senate District 12',
    district: 'District 12',
    slug: 'fixture-state-senate-12',
  },
  {
    rule: 'state-house',
    office: 'Tennessee House of Representatives District 99',
    district: 'District 99',
    slug: 'fixture-state-house-99',
  },
];

describe('the Tennessee contest map', () => {
  it('has one case per rule', () => {
    expect(CASES.map((c) => c.rule)).toEqual(TN_OFFICE_RULES.map((rule) => rule.id));
  });

  for (const c of CASES) {
    it(`contest map: ${c.rule}`, () => {
      expect(resolveOffice(row(c.office, c.district), context)).toBe(c.slug);
    });
  }

  it('two offices match gives null', () => {
    const doubled: ParseContext = {
      ...context,
      offices: [...context.offices, office('fixture-governor-again', 'governor', 'tiger:state:47')],
    };
    expect(resolveOffice(row('Governor', null), doubled)).toBeNull();
  });

  it('a district the context lacks gives null', () => {
    expect(resolveOffice(row('Tennessee Senate District 13', 'District 13'), context)).toBeNull();
  });

  it('a text no rule reads gives null', () => {
    expect(resolveOffice(row('County Mayor', null), context)).toBeNull();
  });
});
