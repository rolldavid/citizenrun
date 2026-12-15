import { describe, expect, it } from 'vitest';
import { fixtureFilingRow } from '../../../testing/filings.ts';
import type { ParseContext } from '../../types.ts';
import { KY_OFFICE_RULES } from '../ky-common/office-text.ts';
import { kySosStatewideParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import { resolveOffice } from './contest-map.ts';

/** A Secretary of State list row: its office text and district, on the 2027 primary. */
function row(office: string, district: string | null = null) {
  return fixtureFilingRow({
    office_text: office,
    district_text: district,
    jurisdiction_text: null,
    filed_on: '2026-11-30',
    election_date: '2027-05-18',
  });
}

/** One case per rule the Secretary of State's list meets, each office as the list writes it. */
const CASES: readonly { rule: string; office: string; district: string | null; slug: string }[] = [
  { rule: 'governor', office: 'Governor', district: null, slug: 'ky-governor-of-kentucky' },
  {
    rule: 'secretary-of-state',
    office: 'Secretary of State',
    district: null,
    slug: 'ky-secretary-of-state-of-kentucky',
  },
  {
    rule: 'attorney-general',
    office: 'Attorney General',
    district: null,
    slug: 'ky-attorney-general-of-kentucky',
  },
  {
    rule: 'auditor-of-public-accounts',
    office: 'Auditor of Public Accounts',
    district: null,
    slug: 'ky-auditor-of-public-accounts-of-kentucky',
  },
  {
    rule: 'state-treasurer',
    office: 'State Treasurer',
    district: null,
    slug: 'ky-state-treasurer-of-kentucky',
  },
  {
    rule: 'commissioner-of-agriculture',
    office: 'Commissioner of Agriculture',
    district: null,
    slug: 'ky-commissioner-of-agriculture-of-kentucky',
  },
  {
    rule: 'commonwealths-attorney',
    office: "Commonwealth's Attorney (unexpired term)",
    district: 'District 30',
    slug: 'ky-kentucky-commonwealth-s-attorney-thirtieth-judicial-circuit',
  },
];

describe("the Secretary of State's filings contest map", () => {
  it('has a case for every statewide and circuit rule', () => {
    expect(CASES.map((c) => c.rule)).toEqual(
      KY_OFFICE_RULES.filter((rule) => rule.place === 'statewide' || rule.place === 'circuit').map(
        (rule) => rule.id,
      ),
    );
  });

  for (const c of CASES) {
    it(`contest map: ${c.rule}`, () => {
      expect(resolveOffice(row(c.office, c.district), kySosStatewideParseContext)).toBe(c.slug);
    });
  }

  it("contest map: a Commonwealth's attorney with no circuit is not placed", () => {
    expect(resolveOffice(row("Commonwealth's Attorney"), kySosStatewideParseContext)).toBeNull();
  });

  it('two offices match gives null', () => {
    const governor = kySosStatewideParseContext.offices.find(
      (office) => office.slug === 'ky-governor-of-kentucky',
    );
    if (governor === undefined) {
      throw new Error('the context has no governor');
    }
    const twice: ParseContext = {
      ...kySosStatewideParseContext,
      offices: [...kySosStatewideParseContext.offices, { ...governor, slug: 'ky-governor-copy' }],
    };
    expect(resolveOffice(row('Governor'), twice)).toBeNull();
  });

  it('the list names no county, so a county office text is not placed', () => {
    expect(resolveOffice(row('SHERIFF'), kySosStatewideParseContext)).toBeNull();
  });
});
