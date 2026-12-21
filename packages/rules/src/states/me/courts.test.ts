import { describe, expect, it } from 'vitest';
import { ME_COURTS_FIXTURES } from '../../__fixtures__/me/courts/index.ts';
import {
  CUMBERLAND_PROBATE,
  SOMERSET_PROBATE,
  YORK_PROBATE,
} from '../../__fixtures__/me/courts/offices.ts';
import { evaluateSignatures } from '../../evaluate.ts';
import { fixtureOffice, runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RulesFixture } from '../../types.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { federalHolidayCalendar, partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { ME_COURT_PROBATE, meCourtsPart, primaryDay } from './courts.ts';

/** The part alone, with the federal holidays (a family other than the statewide one gives none). */
const rules = partRulesForTest('ME', meCourtsPart);
const holidays = federalHolidayCalendar('ME');

const NEVER_ROLLS_WRITE_IN =
  '21-A M.R.S. §722-A: the 60th day (to 2023) before a Tuesday election is a Friday, 9 to 15 April or 3 to 9 September; the 70th day (from 2023) is a Tuesday, 30 March to 5 April or 24 to 30 August; no legal holiday falls on those days';

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'me.me_court_probate.party_primary',
    trackSet: ME_COURT_PROBATE,
    track: 'party_primary',
    rolled: {
      caseId: 'me-2026-primary-cumberland',
      field: 'closesOn',
      unrolled: '2026-03-15',
      direction: 'next_business_day',
    },
  },
  {
    id: 'me.me_court_probate.independent',
    trackSet: ME_COURT_PROBATE,
    track: 'independent',
    rolled: {
      caseId: 'me-2024-general-york',
      field: 'closesOn',
      unrolled: '2024-06-01',
      direction: 'next_business_day',
    },
  },
  {
    id: 'me.me_court_probate.nonpartisan',
    trackSet: ME_COURT_PROBATE,
    track: 'nonpartisan',
    rolled: {
      caseId: 'me-2024-general-somerset',
      field: 'closesOn',
      unrolled: '2024-06-01',
      direction: 'next_business_day',
    },
  },
  {
    id: 'me.me_court_probate.write_in',
    trackSet: ME_COURT_PROBATE,
    track: 'write_in',
    rolled: { never: true, fields: ['closesOn'], reason: NEVER_ROLLS_WRITE_IN },
  },
];

describe('the courts part alone', () => {
  runStateRulesSuite({
    state: 'ME',
    rules,
    fixtures: ME_COURTS_FIXTURES,
    declaredRules,
    // The Secretary of State's host, and the Legislature's library, which keeps the earlier guides.
    officialHosts: ['www1.maine.gov', 'lldc.mainelegislature.org'],
    // The judges of probate are nominated at the party primaries (21-A M.R.S. §331), except
    // Somerset County's, which its charter makes non-partisan.
    partisanOfficeTypes: ['trial-judge'],
    partyPrimaryExempt: false,
  });
});

/** A fixture office as a whole office of the template: four-year terms, no stagger group read. */
const officeOf = (office: RulesFixture['cases'][number]['office']): OfficeRef => ({
  state: 'ME',
  countyGeoid: null,
  staggerGroup: null,
  termYears: 4,
  payAnnualCents: null,
  jurisdictionKind: 'county',
  partisan: null,
  population: null,
  derivedCycle: null,
  ...office,
});
const york = officeOf(YORK_PROBATE);
const cumberland = officeOf(CUMBERLAND_PROBATE);
const somerset = officeOf(SOMERSET_PROBATE);
const view = (office: OfficeRef, contest: ContestRef) =>
  rules
    .filingTracks({ office, contest })
    .map((t) => [
      t.track,
      t.closesOn.value,
      t.closesTime?.value ?? null,
      t.petitionDue?.value ?? null,
    ]);

describe('Maine courts part', () => {
  it('fixtures reproduce the published calendars', () => {
    // The 2026 guide: petitions by 5 p.m. on Monday 16 March (15 March was a Sunday), non-party
    // petitions by 1 June, write-in declarations by 31 March and 25 August.
    expect(view(cumberland, { date: '2026-06-09', kind: 'primary', party: 'democratic' })).toEqual([
      ['party_primary', '2026-03-16', '17:00', '2026-03-16'],
      ['write_in', '2026-03-31', '17:00', null],
    ]);
    expect(view(cumberland, { date: '2026-11-03', kind: 'general', party: null })).toEqual([
      ['independent', '2026-06-01', '17:00', '2026-06-01'],
      ['write_in', '2026-08-25', '17:00', null],
    ]);
    // Somerset County: the non-partisan petition, 1 June 2024 a Saturday moved to Monday 3 June.
    expect(view(somerset, { date: '2024-11-05', kind: 'general', party: null })).toEqual([
      ['nonpartisan', '2024-06-03', '17:00', '2024-06-03'],
      ['write_in', '2024-08-27', '17:00', null],
    ]);
    expect(ME_COURTS_FIXTURES.map((f) => f.source.sha256)).toEqual([
      '90d4de518b1cbd384069638a32facc33fba4ef8fe520fd7f2ede0bf3f7c9a5c1',
      '99f2f9772d460396903d7728265e4e53e5d69bb43109b17b002515caae108df1',
      '73daee9ecfb22c0356e3814f9adcbeaaefd8432e4b2e3585cd58d241836c1c23',
    ]);
  });

  it('ids carry the family prefix', () => {
    expect(meCourtsPart.family).toBe('courts');
    expect(meCourtsPart.schedules).toEqual(['me_court_probate']);
    expect(meCourtsPart.trackSets).toEqual(['me_court_probate']);
    for (const id of [...meCourtsPart.schedules, ...meCourtsPart.trackSets]) {
      expect(id.startsWith('me_court_')).toBe(true);
      // The fixtures, which carry the fragment's ids, run on each id of the part; that the fragment
      // names each is checked by its expansion test.
      expect(
        ME_COURTS_FIXTURES.some((f) =>
          f.cases.some((c) => c.office.schedule === id || c.office.trackSet === id),
        ),
      ).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of ME_COURTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const office = fixtureOffice('ME', fixtureCase.office, fixtureCase.id);
        const year = Number(fixtureCase.contest.date.slice(0, 4));
        for (const out of rules.contests({ office, year })) {
          const kinds = rules
            .filingTracks({ office, contest: { date: out.date, kind: out.kind, party: out.party } })
            .map((t) => t.track);
          expect(new Set(kinds).size).toBe(kinds.length);
          const want: TrackKind[] =
            office.partisan === false
              ? ['nonpartisan', 'write_in']
              : out.kind === 'primary'
                ? ['party_primary', 'write_in']
                : ['independent', 'write_in'];
          expect(kinds).toEqual(want);
        }
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(meCourtsPart.runPlanOfficeTypes).toEqual(['trial-judge']);
    const tracks: TrackKind[] = ['party_primary', 'independent', 'nonpartisan', 'write_in'];
    for (const track of tracks) {
      const plan = rules.runPlan('trial-judge', track, '2026-01-02');
      expect(plan).not.toBeNull();
      if (plan === null) {
        continue;
      }
      expect(() => {
        assertRunPlanTemplate(plan, 'ME');
      }).not.toThrow();
      expect(plan.steps.map((s) => [s.id, s.anchor])).toEqual([
        ['check_eligibility', null],
        ['choose_ballot_line', null],
        ['collect_signatures', 'petition_due'],
        ['prepare_declaration', 'closes_on'],
        ['pay_filing_fee', 'closes_on'],
        ['file_paperwork', 'closes_on'],
        ['confirm_on_ballot', null],
      ]);
      expect(plan.steps[0]?.note?.ruleCitation).toBe('4 M.R.S. §301');
    }
    expect(
      rules.runPlan('trial-judge', 'party_primary', '2026-01-02')?.steps[1]?.note?.ruleCitation,
    ).toBe('21-A M.R.S. §331(1)');
    // No plan for another type, no track, or a date before the texts it quotes.
    expect(rules.runPlan('sheriff', 'party_primary', '2026-01-02')).toBeNull();
    expect(rules.runPlan('trial-judge', null, '2026-01-02')).toBeNull();
    expect(rules.runPlan('trial-judge', 'party_primary', '2025-09-23')).toBeNull();
    // The plan starts with PL 2025, c. 397, whose texts of §335(2) and §722-A(1) it quotes.
    const writeIn = rules.runPlan('trial-judge', 'write_in', '2025-09-24');
    expect(writeIn?.validFrom).toBe('2025-09-24');
    expect(writeIn?.steps[5]?.note?.ruleCitation).toBe('21-A M.R.S. §722-A(1)');
  });

  it('the signature ranges are ranges', () => {
    const [primary] = rules.filingTracks({
      office: york,
      contest: { date: '2024-06-11', kind: 'primary', party: 'democratic' },
    });
    expect(primary?.signatures?.value).toEqual({ kind: 'range', min: 150, max: 200 });
    expect(primary?.signatures?.citation.citation).toBe('21-A M.R.S. §335(5)(D)');
    expect(primary?.withdrawalDeadline?.value).toBe('2024-04-02');
    expect(primary?.withdrawalDeadline?.citation.citation).toBe('21-A M.R.S. §371(4)');
    if (primary?.signatures != null) {
      expect(evaluateSignatures(primary.signatures.value, { office: york })).toBe(150);
    }
    const [independent] = rules.filingTracks({
      office: york,
      contest: { date: '2024-11-05', kind: 'general', party: null },
    });
    expect(independent?.signatures?.value).toEqual({ kind: 'range', min: 300, max: 400 });
    expect(independent?.withdrawalDeadline?.value).toBe('2024-08-27');
    expect(independent?.withdrawalDeadline?.citation.citation).toBe('21-A M.R.S. §374-A(3)(A)');
    // Somerset County's own petitions: no section read states the count.
    const [nonpartisan] = rules.filingTracks({
      office: somerset,
      contest: { date: '2024-11-05', kind: 'general', party: null },
    });
    expect(nonpartisan?.signatures).toBeNull();
  });

  it('a weekend moves the deadline to the next business day', () => {
    // 15 March 2026 was a Sunday: Monday 16 March, cited to 21-A M.R.S. §6.
    const [primary] = rules.filingTracks({
      office: cumberland,
      contest: { date: '2026-06-09', kind: 'primary', party: 'democratic' },
    });
    expect(primary?.closesOn.value).toBe('2026-03-16');
    expect(primary?.closesOn.citation.citation).toBe('21-A M.R.S. §6');
    expect(primary?.closesTime?.citation.citation).toBe('21-A M.R.S. §335(8)');
    // 15 March 2022 was a Tuesday: no move, the statute itself.
    const [unmoved] = rules.filingTracks({
      office: cumberland,
      contest: { date: '2022-06-14', kind: 'primary', party: 'democratic' },
    });
    expect(unmoved?.closesOn.citation.citation).toBe('21-A M.R.S. §335(8)');
  });

  it('the write-in declaration follows the text in force', () => {
    const general2022 = rules.filingTracks({
      office: cumberland,
      contest: { date: '2022-11-08', kind: 'general', party: null },
    });
    expect(general2022[1]?.closesOn.citation.citation).toBe(
      '21-A M.R.S. §722-A (PL 2015, c. 447, §26)',
    );
    const general2024 = rules.filingTracks({
      office: york,
      contest: { date: '2024-11-05', kind: 'general', party: null },
    });
    expect(general2024[1]?.closesOn.citation.citation).toBe(
      '21-A M.R.S. §722-A (PL 2023, c. 304, Pt. A, §13)',
    );
    // PL 2025, c. 397 re-enacted the section, the 70-day sentence as subsection 1, from 24 September 2025.
    const general2026 = rules.filingTracks({
      office: cumberland,
      contest: { date: '2026-11-03', kind: 'general', party: null },
    });
    expect(general2026[1]?.closesOn.value).toBe('2026-08-25');
    expect(general2026[1]?.closesOn.citation.citation).toBe('21-A M.R.S. §722-A(1)');
    expect(general2026[1]?.signatures?.value).toEqual({ kind: 'none' });
  });

  it('elections follow the schedule', () => {
    // The 2nd Tuesday of June and the Tuesday after the first Monday of November.
    expect(primaryDay(2028)).toBe('2028-06-13');
    expect(
      rules
        .contests({ office: york, year: 2028 })
        .map(({ date, kind, party }) => [date, kind, party]),
    ).toEqual([
      ['2028-06-13', 'primary', 'democratic'],
      ['2028-06-13', 'primary', 'green_independent'],
      ['2028-06-13', 'primary', 'libertarian'],
      ['2028-06-13', 'primary', 'republican'],
      ['2028-11-07', 'general', null],
    ]);
    expect(rules.contests({ office: somerset, year: 2028 }).map((c) => [c.date, c.kind])).toEqual([
      ['2028-11-07', 'general'],
    ]);
    // No contest in an odd year; the template's stagger picks each county's years.
    expect(rules.contests({ office: york, year: 2027 })).toEqual([]);
    // Somerset County has no primary and so no primary track.
    expect(
      rules.filingTracks({
        office: somerset,
        contest: { date: '2024-06-11', kind: 'primary', party: 'democratic' },
      }),
    ).toEqual([]);
  });

  it('certification follows the tabulation deadline', () => {
    // 20 days after 3 November 2026 is Monday 23 November.
    const general = rules.certificationDate({
      office: cumberland,
      contest: { date: '2026-11-03', kind: 'general', party: null },
    });
    expect(general?.value).toBe('2026-11-23');
    expect(general?.citation.citation).toBe('21-A M.R.S. §722');
    // 20 days after 14 June 2022 is Monday 4 July, a legal holiday: Tuesday 5 July.
    const primary = rules.certificationDate({
      office: cumberland,
      contest: { date: '2022-06-14', kind: 'primary', party: 'democratic' },
    });
    expect(primary?.value).toBe('2022-07-05');
    expect(primary?.citation.citation).toBe('21-A M.R.S. §6');
    // Before the first year served, none.
    expect(
      rules.certificationDate({
        office: somerset,
        contest: { date: '2020-11-03', kind: 'general', party: null },
      }),
    ).toBeNull();
  });

  it('another schedule or track set, or a year before those served, is refused', () => {
    const other: OfficeRef = { ...york, schedule: 'me_county_commission', trackSet: 'me_county' };
    expect(() => meCourtsPart.contests({ office: other, year: 2026 }, holidays)).toThrow(
      RangeError,
    );
    expect(() =>
      meCourtsPart.filingTracks(
        { office: other, contest: { date: '2026-11-03', kind: 'general', party: null } },
        holidays,
      ),
    ).toThrow(RangeError);
    expect(() => rules.contests({ office: york, year: 2020 })).toThrow(RangeError);
    expect(() => rules.contests({ office: somerset, year: 2020 })).toThrow(RangeError);
    expect(
      rules.filingTracks({
        office: york,
        contest: { date: '2020-11-03', kind: 'general', party: null },
      }),
    ).toEqual([]);
  });
});
