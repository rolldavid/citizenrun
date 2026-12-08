// Massachusetts's courts part alone (D-951), on the federal holiday list: the empty fixture set
// through the shared checker, and the part's own cases from the sections it quotes.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { MA_COURTS_FIXTURES } from '../../__fixtures__/ma/courts/index.ts';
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
  APPEALS_COURT,
  JUDGES_RETIREMENT,
  JUDGES_TENURE,
  JUDICIAL_OFFICERS_APPOINTED,
  JUSTICES_OF_THE_PEACE,
  MA_COURTS_BASES,
  SUPREME_JUDICIAL_COURT,
  TRIAL_COURT,
  maCourtsPart,
} from './courts.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('MA', maCourtsPart);

const SUITE: StateSuiteInput = {
  state: 'MA',
  rules,
  fixtures: MA_COURTS_FIXTURES,
  // The part gives no track, so no (track set, track) pair is exercised and none is declared.
  declaredRules: [],
  officialHosts: ['www.sec.state.ma.us', 'malegislature.gov'],
  // No court office of Massachusetts is on any ballot.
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
 * A Superior Court justice asked about on ids another family of Massachusetts declares: the courts
 * part owns no id, so the part alone answers nothing for it.
 */
const SUPERIOR_COURT_JUSTICE: OfficeRef = {
  state: 'MA',
  templateKey: 'superior-court-justice',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'state',
  countyGeoid: null,
  partisan: null,
  schedule: 'ma_state_election',
  trackSet: 'ma_party_nomination',
  staggerGroup: null,
  termYears: null,
  payAnnualCents: null,
  population: null,
  derivedCycle: null,
};

/** The 2024 and 2026 state election days a caller may ask about. */
const ASKED: readonly ContestRef[] = [
  { date: '2024-11-05', kind: 'general', party: null },
  { date: '2026-11-03', kind: 'general', party: null },
];

describe('Massachusetts courts part', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      // No court office of Massachusetts is elected (Mass. Const. Pt. 2, c. 2, § 1, art. 9), so no
      // official calendar publishes a date of the family (D-380): no fixture, no case and no
      // declaration, and every check but the cycle check passes on that empty set.
      expect(MA_COURTS_FIXTURES).toEqual([]);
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
    // The pipeline's family test checks that data/templates/ma/courts.yaml names no id either.
    expect(maCourtsPart.family).toBe('courts');
    expect(maCourtsPart.schedules).toEqual([]);
    expect(maCourtsPart.trackSets).toEqual([]);
    for (const id of [...maCourtsPart.schedules, ...maCourtsPart.trackSets]) {
      expect(id).toMatch(/^ma_court_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual([]);
    expect(rules.trackSets).toEqual([]);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const contests = [
        ...ASKED,
        ...MA_COURTS_FIXTURES.flatMap((f) => f.cases.map((c) => c.contest)),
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
    expect(maCourtsPart.runPlanOfficeTypes).toEqual([]);
    let answered = 0;
    for (const officeTypeId of FAMILY_TYPES) {
      for (const track of [...TRACKS, null]) {
        for (const plan of [
          rules.runPlan(officeTypeId, track, '2026-01-05'),
          maCourtsPart.runPlan(officeTypeId, track, '2026-01-05'),
        ]) {
          if (plan !== null) {
            answered += 1;
            assertRunPlanTemplate(plan, 'MA');
          }
        }
      }
    }
    // No court office files papers, so the part gives no run plan and the API keeps the generic one.
    expect(answered).toBe(0);
  });

  it('no court office of Massachusetts is elected', () => {
    for (const basis of MA_COURTS_BASES) {
      expect(basis.sourceUrl.startsWith('https://')).toBe(true);
      expect(new URL(basis.sourceUrl).hostname).toBe('malegislature.gov');
      expect(basis.citation).toMatch(
        /^(Mass\. Const\. (Pt\. 2, c\. [23], (§ 1, )?art\. \d+|amend\. art\. \d+)|M\.G\.L\. c\. 211[AB]?, § 1)$/,
      );
      expect(basis.quote.length).toBeGreaterThan(20);
    }
    expect(JUDICIAL_OFFICERS_APPOINTED.quote).toContain(
      'All judicial officers, [the attorney-general,] the solicitor-general',
    );
    expect(JUDICIAL_OFFICERS_APPOINTED.quote).toContain(
      'shall be nominated and appointed by the governor, by and with the advice and consent of the council',
    );
    expect(JUDGES_TENURE.quote).toContain('shall hold their offices during good behavior');
    expect(JUDGES_RETIREMENT.quote).toContain('upon attaining seventy years of age');
    expect(JUSTICES_OF_THE_PEACE.quote).toContain(
      'all commissions of justices of the peace shall expire and become void, in the term of seven years',
    );
    expect(SUPREME_JUDICIAL_COURT.quote).toContain('one chief justice and six associate justices');
    expect(APPEALS_COURT.quote).toContain('a chief justice and twenty-four associate justices');
    expect(TRIAL_COURT.quote).toContain('the superior court department');
  });

  it('a direct call names an id the part does not declare and throws', () => {
    const holidays = (year: number) => ({ state: 'MA', year, holidays: [] });
    const [contest] = ASKED;
    if (contest === undefined) {
      throw new Error('no contest asked');
    }
    expect(() =>
      maCourtsPart.contests({ office: SUPERIOR_COURT_JUSTICE, year: 2026 }, holidays),
    ).toThrow(new RangeError('MA courts: unknown schedule ma_state_election'));
    expect(() =>
      maCourtsPart.filingTracks({ office: SUPERIOR_COURT_JUSTICE, contest }, holidays),
    ).toThrow(new RangeError('MA courts: unknown track set ma_party_nomination'));
    expect(() =>
      maCourtsPart.certificationDate({ office: SUPERIOR_COURT_JUSTICE, contest }, holidays),
    ).toThrow(new RangeError('MA courts: unknown schedule ma_state_election'));
  });
});
