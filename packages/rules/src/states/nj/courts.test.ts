// New Jersey's courts part alone (D-951), on the federal holiday list: the empty fixture set through
// the shared checker, and the part's own cases from the sections it quotes.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { NJ_COURTS_FIXTURES } from '../../__fixtures__/nj/courts/index.ts';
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
  CENTRAL_MUNICIPAL_JUDGE_APPOINTED,
  JUDGES_APPOINTED,
  JUDGES_CANDIDACY,
  JUDGES_RETIREMENT,
  JUDGES_TENURE,
  JUDICIAL_POWER,
  MUNICIPAL_COURTS,
  MUNICIPAL_JUDGE_TERM,
  MUNICIPAL_JUDGES_APPOINTED,
  NJ_COURTS_BASES,
  SUPERIOR_COURT,
  SUPREME_COURT,
  TAX_COURT_TENURE,
  njCourtsPart,
} from './courts.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('NJ', njCourtsPart);

const SUITE: StateSuiteInput = {
  state: 'NJ',
  rules,
  fixtures: NJ_COURTS_FIXTURES,
  // The part gives no track, so no (track set, track) pair is exercised and none is declared.
  declaredRules: [],
  officialHosts: ['www.nj.gov', 'nj.gov', 'www.njleg.state.nj.us', 'lis.njleg.state.nj.us'],
  // No court office of New Jersey is on any ballot.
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
 * A Superior Court judge asked about on ids another family of New Jersey declares: the courts part
 * owns no id, so the part alone answers nothing for it.
 */
const SUPERIOR_COURT_JUDGE: OfficeRef = {
  state: 'NJ',
  templateKey: 'superior-court-judge',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'state',
  countyGeoid: null,
  partisan: null,
  schedule: 'nj_general',
  trackSet: 'nj_partisan',
  staggerGroup: null,
  termYears: null,
  payAnnualCents: null,
  population: null,
  derivedCycle: null,
};

/** The 2024, 2025 and 2026 general election days a caller may ask about. */
const ASKED: readonly ContestRef[] = [
  { date: '2024-11-05', kind: 'general', party: null },
  { date: '2025-11-04', kind: 'general', party: null },
  { date: '2026-11-03', kind: 'general', party: null },
];

describe('New Jersey courts part', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      // No court office of New Jersey is elected (N.J. Const. art. VI, § VI, ¶ 1; N.J.S.A. 2B:12-4),
      // so no official calendar publishes a date of the family (D-380): no fixture, no case and no
      // declaration, and every check but the cycle check passes on that empty set.
      expect(NJ_COURTS_FIXTURES).toEqual([]);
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
    // The pipeline's family test checks that data/templates/nj/courts.yaml names no id either.
    expect(njCourtsPart.family).toBe('courts');
    expect(njCourtsPart.schedules).toEqual([]);
    expect(njCourtsPart.trackSets).toEqual([]);
    for (const id of [...njCourtsPart.schedules, ...njCourtsPart.trackSets]) {
      expect(id).toMatch(/^nj_court_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual([]);
    expect(rules.trackSets).toEqual([]);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const contests = [
        ...ASKED,
        ...NJ_COURTS_FIXTURES.flatMap((f) => f.cases.map((c) => c.contest)),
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
    expect(njCourtsPart.runPlanOfficeTypes).toEqual([]);
    let answered = 0;
    for (const officeTypeId of FAMILY_TYPES) {
      for (const track of [...TRACKS, null]) {
        for (const plan of [
          rules.runPlan(officeTypeId, track, '2026-01-05'),
          njCourtsPart.runPlan(officeTypeId, track, '2026-01-05'),
        ]) {
          if (plan !== null) {
            answered += 1;
            assertRunPlanTemplate(plan, 'NJ');
          }
        }
      }
    }
    // No court office files papers, so the part gives no run plan and the API keeps the generic one.
    expect(answered).toBe(0);
  });

  it('no court office of New Jersey is elected', () => {
    for (const basis of NJ_COURTS_BASES) {
      expect(basis.sourceUrl.startsWith('https://')).toBe(true);
      expect(['www.njleg.state.nj.us', 'lis.njleg.state.nj.us']).toContain(
        new URL(basis.sourceUrl).hostname,
      );
      expect(basis.citation).toMatch(
        /^(N\.J\. Const\. art\. VI, § (I|II|III|VI), ¶ \d|N\.J\.S\.A\. 2B:1[23]-\d+)$/,
      );
      expect(basis.quote.length).toBeGreaterThan(20);
    }
    expect(JUDICIAL_POWER.quote).toContain(
      'a Supreme Court, a Superior Court, and other courts of limited jurisdiction',
    );
    expect(SUPREME_COURT.quote).toContain('a Chief Justice and six Associate Justices');
    expect(SUPERIOR_COURT.quote).toContain('an Appellate Division');
    expect(JUDGES_APPOINTED.quote).toContain(
      'The Governor shall nominate and appoint, with the advice and consent of the Senate',
    );
    expect(JUDGES_APPOINTED.quote).toContain(
      'the judges of the inferior courts with jurisdiction extending to more than one municipality',
    );
    expect(JUDGES_TENURE.quote).toContain(
      'initial terms of 7 years and upon reappointment shall hold their offices during good behavior',
    );
    expect(JUDGES_RETIREMENT.quote).toContain('upon attaining the age of 70 years');
    expect(JUDGES_CANDIDACY.quote).toContain('shall thereby forfeit his judicial office');
    expect(TAX_COURT_TENURE.quote).toContain(
      'upon reappointment shall hold their offices during good behavior',
    );
    expect(MUNICIPAL_COURTS.quote).toBe('Every municipality shall establish a municipal court.');
    expect(MUNICIPAL_JUDGE_TERM.quote).toContain(
      'a term of three years from the date of appointment',
    );
    expect(MUNICIPAL_JUDGES_APPOINTED.quote).toContain(
      'the municipal judge shall be appointed by the governing body of the municipality',
    );
    expect(CENTRAL_MUNICIPAL_JUDGE_APPOINTED.quote).toContain(
      'shall be nominated and appointed by the Governor with the advice and consent of the Senate',
    );
  });

  it('a direct call names an id the part does not declare and throws', () => {
    const holidays = (year: number) => ({ state: 'NJ', year, holidays: [] });
    const [contest] = ASKED;
    if (contest === undefined) {
      throw new Error('no contest asked');
    }
    expect(() =>
      njCourtsPart.contests({ office: SUPERIOR_COURT_JUDGE, year: 2026 }, holidays),
    ).toThrow(new RangeError('NJ courts: unknown schedule nj_general'));
    expect(() =>
      njCourtsPart.filingTracks({ office: SUPERIOR_COURT_JUDGE, contest }, holidays),
    ).toThrow(new RangeError('NJ courts: unknown track set nj_partisan'));
    expect(() =>
      njCourtsPart.certificationDate({ office: SUPERIOR_COURT_JUDGE, contest }, holidays),
    ).toThrow(new RangeError('NJ courts: unknown schedule nj_general'));
  });
});
