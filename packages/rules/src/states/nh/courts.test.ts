// New Hampshire's courts part alone (D-951), on the federal holiday list: the empty fixture set
// through the shared checker, and the part's own cases from the sections it quotes.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { NH_COURTS_FIXTURES } from '../../__fixtures__/nh/courts/index.ts';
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
  AGE_LIMITATION,
  CIRCUIT_COURT_DIVISIONS,
  CIRCUIT_COURT_JUDGES,
  CIRCUIT_COURT_VACANCIES,
  CLERKS_OF_COURT,
  JUSTICES_OF_THE_PEACE,
  NH_COURTS_BASES,
  SUPERIOR_COURT,
  SUPREME_COURT,
  nhCourtsPart,
} from './courts.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('NH', nhCourtsPart);

const SUITE: StateSuiteInput = {
  state: 'NH',
  rules,
  fixtures: NH_COURTS_FIXTURES,
  // The part gives no track, so no (track set, track) pair is exercised and none is declared.
  declaredRules: [],
  officialHosts: ['gc.nh.gov', 'sos.nh.gov'],
  // No court office of New Hampshire is on any ballot.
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
const YEARS = Array.from({ length: 2033 - 2021 + 1 }, (_, i) => 2021 + i);

/**
 * A Superior Court justice asked about on ids another family of New Hampshire declares: the courts
 * part owns no id, so the part alone answers nothing for it.
 */
const SUPERIOR_COURT_JUSTICE: OfficeRef = {
  state: 'NH',
  templateKey: 'superior-court-justice',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'state',
  countyGeoid: null,
  partisan: null,
  schedule: 'nh_state',
  trackSet: 'nh_partisan',
  staggerGroup: null,
  termYears: null,
  payAnnualCents: null,
  population: null,
  derivedCycle: null,
};

/** The 2024, 2025 and 2026 general election days and a March town election a caller may ask about. */
const ASKED: readonly ContestRef[] = [
  { date: '2024-11-05', kind: 'general', party: null },
  { date: '2025-03-11', kind: 'general', party: null },
  { date: '2026-11-03', kind: 'general', party: null },
];

describe('New Hampshire courts part', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      // No court office of New Hampshire is elected (RSA 490:1, 491:1, 490-F:5, 455-A:1), so no
      // official calendar publishes a date of the family (D-380): no fixture, no case and no
      // declaration, and every check but the cycle check passes on that empty set.
      expect(NH_COURTS_FIXTURES).toEqual([]);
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
        expect(rules.contests({ office: SUPERIOR_COURT_JUSTICE, year })).toEqual([]);
      }
    });
    expect(await checkZoneProof(SUITE)).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    // The pipeline's family test checks that data/templates/nh/courts.yaml names no id either.
    expect(nhCourtsPart.family).toBe('courts');
    expect(nhCourtsPart.schedules).toEqual([]);
    expect(nhCourtsPart.trackSets).toEqual([]);
    for (const id of [...nhCourtsPart.schedules, ...nhCourtsPart.trackSets]) {
      expect(id).toMatch(/^nh_court_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual([]);
    expect(rules.trackSets).toEqual([]);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const contests = [
        ...ASKED,
        ...NH_COURTS_FIXTURES.flatMap((f) => f.cases.map((c) => c.contest)),
      ];
      for (const contest of contests) {
        const kinds = rules
          .filingTracks({ office: SUPERIOR_COURT_JUSTICE, contest })
          .map((t) => t.track);
        expect(new Set(kinds).size).toBe(kinds.length);
        expect(kinds).toEqual([]);
        expect(rules.certificationDate({ office: SUPERIOR_COURT_JUSTICE, contest })).toBeNull();
      }
    });
  });

  it('run plans pass the shared check', () => {
    expect(nhCourtsPart.runPlanOfficeTypes).toEqual([]);
    let answered = 0;
    for (const officeTypeId of FAMILY_TYPES) {
      for (const track of [...TRACKS, null]) {
        for (const plan of [
          rules.runPlan(officeTypeId, track, '2026-01-05'),
          nhCourtsPart.runPlan(officeTypeId, track, '2026-01-05'),
        ]) {
          if (plan !== null) {
            answered += 1;
            assertRunPlanTemplate(plan, 'NH');
          }
        }
      }
    }
    // No court office files papers, so the part gives no run plan and the API keeps the generic one.
    expect(answered).toBe(0);
  });

  it('no court office of New Hampshire is elected', () => {
    for (const basis of NH_COURTS_BASES) {
      expect(basis.sourceUrl.startsWith('https://gc.nh.gov/rsa/html/')).toBe(true);
      expect(new URL(basis.sourceUrl).hostname).toBe('gc.nh.gov');
      expect(basis.citation).toMatch(/^RSA \d+(-[A-Z])?:\d+(, [IVX]+)?$/);
      expect(basis.quote.length).toBeGreaterThan(20);
    }
    expect(SUPREME_COURT.quote).toContain(
      '5 justices appointed and commissioned as prescribed by the constitution',
    );
    expect(SUPERIOR_COURT.quote).toContain(
      'Said justices shall be appointed and commissioned as prescribed by the constitution',
    );
    expect(CIRCUIT_COURT_DIVISIONS.quote).toContain(
      'a probate division, a district division, and a family division',
    );
    expect(CIRCUIT_COURT_JUDGES.quote).toContain(
      'previously appointed and commissioned by the governor and council',
    );
    expect(CIRCUIT_COURT_VACANCIES.quote).toContain(
      'appointments to fill vacancies which exist on the effective date of this chapter in the former probate and district courts',
    );
    expect(AGE_LIMITATION.quote).toContain('attain the age of 70 years');
    expect(AGE_LIMITATION.quote).toContain('such vacancy shall be filled according to law');
    expect(JUSTICES_OF_THE_PEACE.quote).toContain(
      'shall be appointed by the governor, with the advice and consent of the executive council',
    );
    expect(CLERKS_OF_COURT.quote).toBe(
      'The justices of the superior court shall appoint a clerk for each county;',
    );
  });

  it('a direct call names an id the part does not declare and throws', () => {
    const holidays = (year: number) => ({ state: 'NH', year, holidays: [] });
    const [contest] = ASKED;
    if (contest === undefined) {
      throw new Error('no contest asked');
    }
    expect(() =>
      nhCourtsPart.contests({ office: SUPERIOR_COURT_JUSTICE, year: 2026 }, holidays),
    ).toThrow(new RangeError('NH courts: unknown schedule nh_state'));
    expect(() =>
      nhCourtsPart.filingTracks({ office: SUPERIOR_COURT_JUSTICE, contest }, holidays),
    ).toThrow(new RangeError('NH courts: unknown track set nh_partisan'));
    expect(() =>
      nhCourtsPart.certificationDate({ office: SUPERIOR_COURT_JUSTICE, contest }, holidays),
    ).toThrow(new RangeError('NH courts: unknown schedule nh_state'));
  });
});
