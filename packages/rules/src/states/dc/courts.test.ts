// The District of Columbia's courts part alone (D-951), on the federal holiday list: the empty fixture
// set through the shared checker, and the part's own cases from the D.C. Code sections it quotes.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { DC_COURTS_FIXTURES } from '../../__fixtures__/dc/courts/index.ts';
import {
  checkCitesStatute,
  checkCyclesPresent,
  checkMatchesCalendar,
  checkOfficialSource,
  checkPartyAndIndependent,
  checkThreeYearsAndRoll,
  checkValidFrom,
  checkZoneProof,
} from '../../testing/check-fixtures.ts';
import type { StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  DC_COURTS_BASES,
  JUDGES_APPOINTED,
  JUDGES_TERM,
  JUDICIAL_POWER,
  MAGISTRATE_JUDGES,
  REAPPOINTMENT,
  dcCourtsPart,
} from './courts.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('DC', dcCourtsPart);

const SUITE: StateSuiteInput = {
  state: 'DC',
  rules,
  fixtures: DC_COURTS_FIXTURES,
  // The part gives no track, so no (track set, track) pair is exercised and none is declared.
  declaredRules: [],
  officialHosts: ['dcboe.org', 'code.dccouncil.gov'],
  // No court office of the District is on any ballot.
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

const FAMILY_TYPES = ['state-appellate-judge', 'trial-judge', 'justice-of-the-peace'];
const TRACKS: readonly TrackKind[] = [
  'party_primary',
  'independent',
  'nonpartisan',
  'write_in',
  'incumbent',
];
const YEARS = Array.from({ length: 2032 - 2022 + 1 }, (_, i) => 2022 + i);

/**
 * A judge of the Superior Court asked about on the ids another family of the District declares: the
 * courts part owns no id, so the part alone answers nothing for it.
 */
const SUPERIOR_COURT_JUDGE: OfficeRef = {
  state: 'DC',
  templateKey: 'superior-court-judge',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'state',
  countyGeoid: null,
  partisan: null,
  schedule: 'dc_general',
  trackSet: 'dc_nonpartisan',
  staggerGroup: null,
  termYears: 15,
  payAnnualCents: null,
  population: null,
  derivedCycle: null,
};

/** The 2024 and 2026 general election days a caller may ask about. */
const ASKED: readonly ContestRef[] = [
  { date: '2024-11-05', kind: 'general', party: null },
  { date: '2026-11-03', kind: 'general', party: null },
];

describe('District of Columbia courts part', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      // No court office of the District is elected (D.C. Code § 1-204.33(a)), so no official
      // calendar publishes a date of the family (D-380): no fixture, no case and no declaration, and
      // every check but the cycle check passes on that empty set.
      expect(DC_COURTS_FIXTURES).toEqual([]);
      for (const check of [
        checkMatchesCalendar,
        checkCitesStatute,
        checkValidFrom,
        checkThreeYearsAndRoll,
        checkOfficialSource,
        checkPartyAndIndependent,
      ]) {
        expect(check(SUITE)).toEqual([]);
      }
      // The cycle check asks for a 2024 and a 2026 date that no calendar can give this family.
      expect(checkCyclesPresent(SUITE).map((p) => p.detail)).toEqual([
        'no fixture holds a contest or case dated in 2024',
        'no fixture holds a contest or case dated in 2026',
      ]);
      // What the empty set stands for: no contest for a judge in any year.
      for (const year of YEARS) {
        expect(rules.contests({ office: SUPERIOR_COURT_JUDGE, year })).toEqual([]);
      }
    });
    expect(await checkZoneProof(SUITE)).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    // The pipeline's family test checks that data/templates/dc/courts.yaml names no id either.
    expect(dcCourtsPart.family).toBe('courts');
    expect(dcCourtsPart.schedules).toEqual([]);
    expect(dcCourtsPart.trackSets).toEqual([]);
    for (const id of [...dcCourtsPart.schedules, ...dcCourtsPart.trackSets]) {
      expect(id).toMatch(/^dc_court_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual([]);
    expect(rules.trackSets).toEqual([]);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const contests = [
        ...ASKED,
        ...DC_COURTS_FIXTURES.flatMap((f) => f.cases.map((c) => c.contest)),
      ];
      for (const contest of contests) {
        const kinds = rules
          .filingTracks({ office: SUPERIOR_COURT_JUDGE, contest })
          .map((t) => t.track);
        expect(new Set(kinds).size).toBe(kinds.length);
        expect(kinds).toEqual([]);
        expect(rules.certificationDate({ office: SUPERIOR_COURT_JUDGE, contest })).toBeNull();
      }
    });
  });

  it('run plans pass the shared check', () => {
    expect(dcCourtsPart.runPlanOfficeTypes).toEqual([]);
    let answered = 0;
    for (const officeTypeId of FAMILY_TYPES) {
      for (const track of [...TRACKS, null]) {
        for (const plan of [
          rules.runPlan(officeTypeId, track, '2026-01-05'),
          dcCourtsPart.runPlan(officeTypeId, track, '2026-01-05'),
        ]) {
          if (plan !== null) {
            answered += 1;
            assertRunPlanTemplate(plan, 'DC');
          }
        }
      }
    }
    // No court office files papers, so the part gives no run plan and the API keeps the generic one.
    expect(answered).toBe(0);
  });

  it('no court office of the District is elected', () => {
    for (const basis of DC_COURTS_BASES) {
      expect(new URL(basis.sourceUrl).hostname).toBe('code.dccouncil.gov');
      expect(basis.sourceUrl.startsWith('https://')).toBe(true);
      expect(basis.citation).toMatch(/^D\.C\. Code § \d+-\d+(\.\d+)?\([a-z]\)$/);
      expect(basis.quote.length).toBeGreaterThan(20);
    }
    expect(JUDICIAL_POWER.quote).toContain('Court of Appeals and the Superior Court');
    expect(JUDGES_APPOINTED.quote).toContain(
      'appoint all judges of the District of Columbia courts',
    );
    expect(JUDGES_TERM.quote).toContain('fifteen years');
    expect(REAPPOINTMENT.quote).toContain('automatically extended for another full term');
    expect(MAGISTRATE_JUDGES.quote).toContain('may appoint magistrate judges');
  });

  it('a direct call names an id the part does not declare and throws', () => {
    const holidays = (year: number) => ({ state: 'DC', year, holidays: [] });
    const [contest] = ASKED;
    if (contest === undefined) {
      throw new Error('no contest asked');
    }
    expect(() =>
      dcCourtsPart.contests({ office: SUPERIOR_COURT_JUDGE, year: 2026 }, holidays),
    ).toThrow(new RangeError('DC courts: unknown schedule dc_general'));
    expect(() =>
      dcCourtsPart.filingTracks({ office: SUPERIOR_COURT_JUDGE, contest }, holidays),
    ).toThrow(new RangeError('DC courts: unknown track set dc_nonpartisan'));
    expect(() =>
      dcCourtsPart.certificationDate({ office: SUPERIOR_COURT_JUDGE, contest }, holidays),
    ).toThrow(new RangeError('DC courts: unknown schedule dc_general'));
  });
});
