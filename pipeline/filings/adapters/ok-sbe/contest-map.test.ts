import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { fixtureFilingRow } from '../../../testing/filings.ts';
import type { ParseContext } from '../../types.ts';
import { okSbeParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import { OK_SBE_CONTEST_RULES, resolveOffice } from './contest-map.ts';

/** A row with the given office text, as the parser writes it, on the given election date. */
function row(office: string, date = '2026-06-16'): AllowedFilingRow {
  return fixtureFilingRow({
    office_text: office,
    district_text: null,
    jurisdiction_text: 'Oklahoma',
    election_date: date,
  });
}

/** One case per rule: the office text of the fixture's rows and the slug from the parse-context fixture. */
const CASES: readonly { rule: string; office: string; slug: string }[] = [
  { rule: 'us-senate', office: 'UNITED STATES SENATOR', slug: 'ok-oklahoma-u-s-senator-class-2' },
  {
    rule: 'us-house',
    office: 'UNITED STATES REPRESENTATIVE DISTRICT 01',
    slug: 'ok-oklahoma-u-s-representative-congressional-district-1',
  },
  { rule: 'governor', office: 'GOVERNOR', slug: 'ok-governor-of-oklahoma' },
  {
    rule: 'lieutenant-governor',
    office: 'LIEUTENANT GOVERNOR',
    slug: 'ok-lieutenant-governor-of-oklahoma',
  },
  {
    rule: 'state-auditor',
    office: 'STATE AUDITOR AND INSPECTOR',
    slug: 'ok-state-auditor-and-inspector-of-oklahoma',
  },
  { rule: 'attorney-general', office: 'ATTORNEY GENERAL', slug: 'ok-attorney-general-of-oklahoma' },
  { rule: 'state-treasurer', office: 'STATE TREASURER', slug: 'ok-state-treasurer-of-oklahoma' },
  {
    rule: 'superintendent',
    office: 'SUPERINTENDENT OF PUBLIC INSTRUCTION',
    slug: 'ok-oklahoma-state-superintendent-of-public-instruction',
  },
  {
    rule: 'labor-commissioner',
    office: 'COMMISSIONER OF LABOR',
    slug: 'ok-commissioner-of-labor-of-oklahoma',
  },
  {
    rule: 'insurance-commissioner',
    office: 'INSURANCE COMMISSIONER',
    slug: 'ok-insurance-commissioner-of-oklahoma',
  },
  {
    rule: 'corporation-commissioner',
    office: 'CORPORATION COMMISSIONER',
    slug: 'ok-oklahoma-corporation-commissioner',
  },
  {
    rule: 'associate-district-judge',
    office: 'ASSOCIATE DISTRICT JUDGE CIMARRON COUNTY',
    slug: 'ok-cimarron-county-associate-district-judge',
  },
  {
    rule: 'district-judge',
    office: 'DISTRICT JUDGE DISTRICT 7, OFFICE 5',
    slug: 'ok-oklahoma-county-district-judge-district-7-office-5',
  },
  {
    rule: 'district-attorney',
    office: 'DISTRICT ATTORNEY DISTRICT 1',
    slug: 'ok-oklahoma-district-attorney-district-1',
  },
  {
    rule: 'state-senate',
    office: 'STATE SENATOR DISTRICT 17 (unexpired)',
    slug: 'ok-oklahoma-state-senate-district-17',
  },
  {
    rule: 'state-house',
    office: 'STATE REPRESENTATIVE DISTRICT 24',
    slug: 'ok-oklahoma-state-house-district-24',
  },
];

describe('ok-sbe contest map', () => {
  it('has one case per rule', () => {
    expect(CASES.map((c) => c.rule)).toEqual(OK_SBE_CONTEST_RULES.map((r) => r.id));
  });

  for (const c of CASES) {
    it(`contest map: ${c.rule}`, () => {
      const matched = OK_SBE_CONTEST_RULES.find((r) => r.test.test(c.office.toLowerCase()));
      expect(matched?.id).toBe(c.rule);
      expect(resolveOffice(row(c.office), okSbeParseContext)).toBe(c.slug);
    });
  }

  it('two offices match gives null', () => {
    const [governor] = okSbeParseContext.offices.filter(
      (office) => office.officeTypeId === 'governor',
    );
    expect(governor).toBeDefined();
    if (governor === undefined) {
      return;
    }
    const twice: ParseContext = {
      ...okSbeParseContext,
      offices: [...okSbeParseContext.offices, { ...governor, slug: 'ok-governor-second' }],
      elections: [
        ...okSbeParseContext.elections.filter((e) => e.officeSlug === governor.slug),
        ...okSbeParseContext.elections
          .filter((e) => e.officeSlug === governor.slug)
          .map((e) => ({ ...e, key: `${e.key}-second`, officeSlug: 'ok-governor-second' })),
      ],
    };
    expect(resolveOffice(row('GOVERNOR'), twice)).toBeNull();
  });

  it('a Senate seat is the one with an election on the row’s date, else in its year', () => {
    // The independent's general: the class 2 seat's election on that day.
    expect(resolveOffice(row('UNITED STATES SENATOR', '2026-11-03'), okSbeParseContext)).toBe(
      'ok-oklahoma-u-s-senator-class-2',
    );
    // A primary the context does not hold: the one seat with an election in 2026.
    expect(resolveOffice(row('UNITED STATES SENATOR', '2026-06-16'), okSbeParseContext)).toBe(
      'ok-oklahoma-u-s-senator-class-2',
    );
    // No seat is up in 2027.
    expect(resolveOffice(row('UNITED STATES SENATOR', '2027-06-15'), okSbeParseContext)).toBeNull();
  });

  it('an office the context lacks keeps a null hint', () => {
    expect(resolveOffice(row('DISTRICT JUDGE DISTRICT 7, OFFICE 1'), okSbeParseContext)).toBeNull();
    expect(resolveOffice(row('STATE REPRESENTATIVE DISTRICT 25'), okSbeParseContext)).toBeNull();
    expect(
      resolveOffice(row('ASSOCIATE DISTRICT JUDGE ADAIR COUNTY'), okSbeParseContext),
    ).toBeNull();
    expect(resolveOffice(row('COUNTY CLERK'), okSbeParseContext)).toBeNull();
  });

  it('a county heading matches the template title by its letters', () => {
    const cimarron = okSbeParseContext.offices.find(
      (office) => office.slug === 'ok-cimarron-county-associate-district-judge',
    );
    expect(cimarron).toBeDefined();
    if (cimarron === undefined) {
      return;
    }
    const leFlore: ParseContext = {
      ...okSbeParseContext,
      offices: [
        ...okSbeParseContext.offices,
        {
          ...cimarron,
          slug: 'ok-le-flore-county-associate-district-judge',
          title: 'Le Flore County Associate District Judge',
        },
      ],
    };
    expect(resolveOffice(row('ASSOCIATE DISTRICT JUDGE LeFLORE COUNTY'), leFlore)).toBe(
      'ok-le-flore-county-associate-district-judge',
    );
  });
});
