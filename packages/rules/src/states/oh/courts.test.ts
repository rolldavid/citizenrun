import { describe, expect, it } from 'vitest';
import { OH_COURTS_FIXTURES } from '../../__fixtures__/oh/courts/index.ts';
import { APPEALS_TENTH, SUPREME_COURT_JUSTICE } from '../../__fixtures__/oh/courts/offices.ts';
import { composeStateRules } from '../../compose.ts';
import { fixtureOffice, runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { ohRules } from '../oh.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { ohBaseRules } from './base.ts';
import {
  OH_COURT_APPEALS,
  OH_COURT_COUNTY,
  OH_COURT_MUNICIPAL,
  ohCourtsPart,
  primaryDay,
} from './courts.ts';

/** Ohio's legal holidays (R.C. 1.14), the registered module's (D-951). */
const holidays = (year: number) => ohBaseRules.holidays(year);
/** The part alone, with the module's holidays. */
const partRules = partRulesForTest('OH', ohCourtsPart, holidays);
/** The part over the base module, whose `oh_judicial` schedule gives the courts' contests. */
const composedRules = composeStateRules({
  state: 'OH',
  holidays,
  base: ohBaseRules,
  parts: [ohCourtsPart],
});

const NEVER_ROLLS_DECLARATION =
  'R.C. 3513.05 makes the declaration due on the 90th day before a Tuesday primary, a Wednesday: 1 to 7 February before a May primary, 16 to 22 December before a March primary; no legal holiday of R.C. 1.14 falls on a Wednesday in those ranges';
const NEVER_ROLLS_INDEPENDENT =
  'R.C. 3513.257 makes the petition due the day before the primary, a Monday: 1 to 7 May or 15 to 21 March; no Monday holiday of R.C. 1.14 (third Monday of January or February, last of May, first of September, second of October) falls there';

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'oh.oh_judicial.party_primary',
    trackSet: 'oh_judicial',
    track: 'party_primary',
    rolled: { never: true, fields: ['closesOn', 'petitionDue'], reason: NEVER_ROLLS_DECLARATION },
  },
  {
    id: 'oh.oh_judicial.independent',
    trackSet: 'oh_judicial',
    track: 'independent',
    rolled: { never: true, fields: ['closesOn', 'petitionDue'], reason: NEVER_ROLLS_INDEPENDENT },
  },
  {
    id: 'oh.oh_judicial.write_in',
    trackSet: 'oh_judicial',
    track: 'write_in',
    rolled: {
      caseId: 'oh-2026-primary-common-pleas-write-in',
      field: 'closesOn',
      unrolled: '2026-02-22',
      direction: 'next_business_day',
    },
  },
  {
    id: 'oh.oh_court_appeals.party_primary',
    trackSet: OH_COURT_APPEALS,
    track: 'party_primary',
    rolled: { never: true, fields: ['closesOn', 'petitionDue'], reason: NEVER_ROLLS_DECLARATION },
  },
  {
    id: 'oh.oh_court_appeals.independent',
    trackSet: OH_COURT_APPEALS,
    track: 'independent',
    rolled: { never: true, fields: ['closesOn', 'petitionDue'], reason: NEVER_ROLLS_INDEPENDENT },
  },
  {
    id: 'oh.oh_court_appeals.write_in',
    trackSet: OH_COURT_APPEALS,
    track: 'write_in',
    rolled: {
      caseId: 'oh-2026-primary-appeals-write-in',
      field: 'closesOn',
      unrolled: '2026-02-22',
      direction: 'next_business_day',
    },
  },
];

describe('the courts part over the base module', () => {
  runStateRulesSuite({
    state: 'OH',
    rules: composedRules,
    fixtures: OH_COURTS_FIXTURES,
    declaredRules,
    officialHosts: ['vote.franklincountyohio.gov', 'codes.ohio.gov'],
    // Judges are nominated at the party primaries and by independents' petitions (R.C. 3513.05,
    // 3513.257); the common pleas judges then stand on the nonpartisan ballot (R.C. 3505.04).
    partisanOfficeTypes: ['state-appellate-judge', 'trial-judge'],
    partyPrimaryExempt: false,
  });
});

const appeals: OfficeRef = fixtureOffice('OH', APPEALS_TENTH, 'tenth district');
const supreme: OfficeRef = fixtureOffice('OH', SUPREME_COURT_JUSTICE, 'supreme court');
/** A whole office on the base module's judicial track set, which the part does not serve. */
const OTHER_TRACK_SET: OfficeRef = {
  state: 'OH',
  templateKey: 'tenth-district-court-of-appeals-judge',
  officeTypeId: 'state-appellate-judge',
  jurisdictionKind: 'state',
  countyGeoid: null,
  partisan: true,
  schedule: 'oh_judicial',
  trackSet: 'oh_judicial',
  staggerGroup: null,
  termYears: 6,
  payAnnualCents: null,
  population: null,
  derivedCycle: null,
};
const PRIMARY_2026: ContestRef = { date: '2026-05-05', kind: 'primary', party: 'republican' };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };

describe('Ohio courts part', () => {
  it('fixtures reproduce the published calendars', () => {
    // The 2026 schedule's court of appeals dates, through the part alone and through the composition.
    for (const rules of [partRules, composedRules]) {
      const primary = rules.filingTracks({ office: appeals, contest: PRIMARY_2026 });
      expect(primary.map((t) => [t.track, t.closesOn.value, t.closesTime?.value])).toEqual([
        ['party_primary', '2026-02-04', '16:00'],
        ['write_in', '2026-02-23', '16:00'],
      ]);
      expect(primary[1]?.signatures?.value).toEqual({ kind: 'none' });
      expect(primary[1]?.signatures?.citation.citation).toBe('R.C. 3513.041');
      const general = rules.filingTracks({ office: appeals, contest: GENERAL_2026 });
      expect(general.map((t) => [t.track, t.closesOn.value, t.closesTime?.value])).toEqual([
        ['independent', '2026-05-04', '16:00'],
        ['write_in', '2026-08-24', '16:00'],
      ]);
    }
    // The contests are the base module's even-year judicial cycle.
    expect(
      composedRules
        .contests({ office: appeals, year: 2026 })
        .map(({ date, kind, party }) => [date, kind, party]),
    ).toEqual([
      ['2026-05-05', 'primary', 'democratic'],
      ['2026-05-05', 'primary', 'republican'],
      ['2026-11-03', 'general', null],
    ]);
    expect(composedRules.contests({ office: appeals, year: 2027 })).toEqual([]);
    expect(OH_COURTS_FIXTURES.map((f) => f.source.sha256)).toEqual([
      '8a94226dadf522239f1e031a62a9d3e94e7acbb710b00c30d626f6ef74e9228c',
      '422ebfae6485639fe9bfdf6c24d10780af68329fac41ef443627526684eea7f5',
      'dfeb41450e364f9f291a2a2ae332a3762c5da0475cad43cb9ee6d69ee13507ed',
    ]);
  });

  it('ids carry the family prefix', () => {
    expect(ohCourtsPart.family).toBe('courts');
    expect(ohCourtsPart.schedules).toEqual(['oh_court_county']);
    expect(ohCourtsPart.trackSets).toEqual(['oh_court_appeals', 'oh_court_municipal']);
    for (const id of [...ohCourtsPart.schedules, ...ohCourtsPart.trackSets]) {
      expect(id.startsWith('oh_court_')).toBe(true);
      expect(ohBaseRules.trackSets).not.toContain(id);
      expect(ohBaseRules.schedules).not.toContain(id);
    }
    // The fixtures run on the one track set that gives tracks; `oh_court_municipal` gives none.
    expect(
      OH_COURTS_FIXTURES.some((f) => f.cases.some((c) => c.office.trackSet === OH_COURT_APPEALS)),
    ).toBe(true);
  });

  it('one track of each kind', () => {
    for (const fixture of OH_COURTS_FIXTURES) {
      for (const contest of fixture.contests) {
        const office = fixtureOffice('OH', contest.office, contest.id);
        for (const out of composedRules.contests({ office, year: contest.year })) {
          const kinds = composedRules
            .filingTracks({ office, contest: { date: out.date, kind: out.kind, party: out.party } })
            .map((track) => track.track);
          expect(new Set(kinds).size).toBe(kinds.length);
          expect(kinds).toEqual(
            out.kind === 'primary' ? ['party_primary', 'write_in'] : ['independent', 'write_in'],
          );
        }
      }
    }
  });

  it('run plans pass the shared check', () => {
    // The part answers no office type's run plan: the base module's plan serves the judges.
    expect(ohCourtsPart.runPlanOfficeTypes).toEqual([]);
    expect(ohCourtsPart.runPlan('state-appellate-judge', 'party_primary', '2026-01-01')).toBeNull();
    const tracks: TrackKind[] = ['party_primary', 'independent'];
    for (const officeTypeId of ['state-appellate-judge', 'trial-judge']) {
      for (const track of tracks) {
        const plan = composedRules.runPlan(officeTypeId, track, '2026-01-01');
        expect(plan).toEqual(ohBaseRules.runPlan(officeTypeId, track, '2026-01-01'));
        if (plan !== null) {
          expect(() => {
            assertRunPlanTemplate(plan, 'OH');
          }).not.toThrow();
        }
      }
    }
  });

  it("a court of appeals candidate files in the district's most populous county with a district's signers", () => {
    const [primary] = composedRules.filingTracks({ office: appeals, contest: PRIMARY_2026 });
    expect(primary?.signatures?.value).toEqual({ kind: 'fixed', count: 50 });
    expect(primary?.signatures?.citation.quote).toBe(
      'shall be signed by not less than fifty qualified electors',
    );
    expect(primary?.whereToFile?.citation.citation).toBe('R.C. 3513.05');
    expect(primary?.whereToFile?.citation.quote).toBe(
      'the petition shall be filed with the board of elections of the county within which the major portion',
    );
    const [independent, writeIn] = composedRules.filingTracks({
      office: appeals,
      contest: GENERAL_2026,
    });
    expect(independent?.signatures?.value).toEqual({
      kind: 'percent_of_votes',
      percent: 1,
      base: 'last_governor',
    });
    expect(independent?.whereToFile?.citation.citation).toBe('R.C. 3513.257');
    expect(writeIn?.whereToFile?.citation.quote).toBe(
      'such declaration shall be filed with the board of elections of the most populous county in such district.',
    );
    // A minor party's candidate needs half (R.C. 3513.05): 25.
    const [green] = composedRules.filingTracks({
      office: appeals,
      contest: { date: '2022-05-03', kind: 'primary', party: 'green' },
    });
    expect(green?.signatures?.value).toEqual({ kind: 'fixed', count: 25 });
    // A justice of the Supreme Court keeps the base module's statewide filing: no county board.
    const [justice] = composedRules.filingTracks({ office: supreme, contest: PRIMARY_2026 });
    expect(justice?.whereToFile).toBeNull();
  });

  it('a holiday moves the write-in declaration to the next open day', () => {
    // 2022: the 72nd day before Tuesday 8 November is Sunday 28 August; R.C. 1.14 gives Monday 29.
    const [, writeIn] = partRules.filingTracks({
      office: appeals,
      contest: { date: '2022-11-08', kind: 'general', party: null },
    });
    expect(writeIn?.closesOn.value).toBe('2022-08-29');
    expect(writeIn?.closesOn.citation.citation).toBe('R.C. 1.14');
    // 2022's primary: the 72nd day before 3 May is Sunday 20 February, and Monday 21 February is
    // Washington-Lincoln day (the third Monday of February), so the next open day is Tuesday 22.
    const [, primaryWriteIn] = partRules.filingTracks({
      office: appeals,
      contest: { date: '2022-05-03', kind: 'primary', party: 'democratic' },
    });
    expect(primaryWriteIn?.closesOn.value).toBe('2022-02-22');
  });

  it('the primary moves to March in a presidential year', () => {
    // 1 March 2028 is a Wednesday: the first Monday is 6 March, the first Tuesday after it 7 March,
    // and the third Tuesday after the first Monday 21 March; 2030's May primary is Tuesday 7 May.
    expect(primaryDay(2028).date).toBe('2028-03-21');
    expect(primaryDay(2028).citation.citation).toBe('R.C. 3501.01(E)(2)');
    expect(primaryDay(2030).date).toBe('2030-05-07');
    const [independent] = partRules.filingTracks({
      office: appeals,
      contest: { date: '2028-11-07', kind: 'general', party: null },
    });
    expect(independent?.closesOn.value).toBe('2028-03-20');
  });

  it('a contest before the text read, or another track set, gets no track', () => {
    expect(
      partRules.filingTracks({
        office: appeals,
        contest: { date: '2020-11-03', kind: 'general', party: null },
      }),
    ).toEqual([]);
    expect(() =>
      ohCourtsPart.filingTracks({ office: OTHER_TRACK_SET, contest: GENERAL_2026 }, holidays),
    ).toThrow(RangeError);
    expect(() => ohCourtsPart.contests({ office: appeals, year: 2026 }, holidays)).toThrow(
      RangeError,
    );
    expect(
      ohCourtsPart.certificationDate({ office: appeals, contest: GENERAL_2026 }, holidays),
    ).toBeNull();
  });
});

// The statute pass (D-942): the county courts' even-year generals and the municipal courts of one
// city, whose filing no published calendar read gives. Ohio puts no judge to a retention vote (Ohio
// Const. art. IV, sec. 6(A)), so no retention case is written.
describe('Ohio courts part, statute pass', () => {
  /** A county court of one county: one part-time judge from 1982 (R.C. 1907.11(A)). */
  const countyCourt: OfficeRef = {
    ...OTHER_TRACK_SET,
    templateKey: 'county-court-judge-a',
    officeTypeId: 'trial-judge',
    jurisdictionKind: 'county',
    countyGeoid: '39067',
    partisan: false,
    schedule: OH_COURT_COUNTY,
    trackSet: 'oh_nonpartisan',
  };
  /** A municipal court whose territory is one city's corporate limits (R.C. 1901.02(A)). */
  const cityCourt: OfficeRef = {
    ...OTHER_TRACK_SET,
    templateKey: 'municipal-court-judge-lakewood',
    officeTypeId: 'trial-judge',
    jurisdictionKind: 'city',
    countyGeoid: '39035',
    partisan: false,
    schedule: 'oh_municipal_general',
    trackSet: OH_COURT_MUNICIPAL,
  };

  it('judicial contests follow their cycle', () => {
    // R.C. 1907.13(C): "at the general election in even-numbered years"; nominated only by petition,
    // so no primary. The template's stagger picks the seats' years (D-923).
    for (const rules of [partRules, composedRules, ohRules]) {
      expect(
        rules
          .contests({ office: countyCourt, year: 2026 })
          .map(({ date, kind, party, dateCitation }) => [date, kind, party, dateCitation.citation]),
      ).toEqual([['2026-11-03', 'general', null, 'R.C. 3501.01(C)']]);
      expect(rules.contests({ office: countyCourt, year: 2028 }).map((c) => c.date)).toEqual([
        '2028-11-07',
      ]);
      expect(rules.contests({ office: countyCourt, year: 2027 })).toEqual([]);
    }
    // The general's canvass closes on the 21st day (R.C. 3505.32), as the base module certifies.
    expect(ohRules.certificationDate({ office: countyCourt, contest: GENERAL_2026 })?.value).toBe(
      '2026-11-24',
    );
    // Its filing is the base module's nonpartisan set: the write-in declaration of R.C. 3513.041.
    expect(
      ohRules.filingTracks({ office: countyCourt, contest: GENERAL_2026 }).map((t) => t.track),
    ).toEqual(['write_in']);
  });

  it('a municipal court of one city gets no track yet', () => {
    const general: ContestRef = { date: '2027-11-02', kind: 'general', party: null };
    for (const rules of [partRules, composedRules, ohRules]) {
      expect(rules.filingTracks({ office: cityCourt, contest: general })).toEqual([]);
    }
    // Its contests are the base module's odd-year general.
    expect(
      ohRules.contests({ office: cityCourt, year: 2027 }).map(({ date, kind }) => [date, kind]),
    ).toEqual([['2027-11-02', 'general']]);
  });

  it('applies R.C. 3513.10 fees to Supreme Court, Court of Appeals, Common Pleas, and county trial judges', () => {
    const primary2028: ContestRef = { date: '2028-03-21', kind: 'primary', party: 'democratic' };
    const general2028: ContestRef = { date: '2028-11-07', kind: 'general', party: null };
    for (const contest of [primary2028, general2028]) {
      for (const track of composedRules.filingTracks({ office: supreme, contest })) {
        expect(track.fee?.value).toEqual({ kind: 'fixed', cents: 15000 });
        expect(track.whereToFile?.value).toBe('the Ohio Secretary of State');
      }
      for (const track of composedRules.filingTracks({ office: appeals, contest })) {
        expect(track.fee?.value).toEqual({ kind: 'fixed', cents: 8000 });
      }
    }
    const commonPleas: OfficeRef = {
      ...OTHER_TRACK_SET,
      templateKey: 'common-pleas-judge-1a',
      officeTypeId: 'trial-judge',
      jurisdictionKind: 'county',
      countyGeoid: '39049',
      partisan: false,
      schedule: 'oh_judicial',
      trackSet: 'oh_judicial',
    };
    for (const contest of [primary2028, general2028]) {
      for (const track of ohRules.filingTracks({ office: commonPleas, contest })) {
        expect(track.fee?.value).toEqual({ kind: 'fixed', cents: 8000 });
        expect(track.fee?.citation.sourceUrl).toBe(
          'https://codes.ohio.gov/ohio-revised-code/section-3513.10',
        );
      }
    }
    const [countyWriteIn] = ohRules.filingTracks({ office: countyCourt, contest: general2028 });
    expect(countyWriteIn?.fee?.value).toEqual({ kind: 'fixed', cents: 8000 });
    // Before R.C. 3513.10's 2025-09-30 effective date, no current-text fee is returned.
    const [earlierAppeals] = composedRules.filingTracks({
      office: appeals,
      contest: { date: '2024-03-19', kind: 'primary', party: 'democratic' },
    });
    expect(earlierAppeals?.fee).toBeNull();
  });
});
