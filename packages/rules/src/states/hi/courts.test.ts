// Hawaii's courts part alone (D-951), on the federal holiday list: the empty fixture set through the
// shared checker, and the part's own cases from the constitutional sections it quotes.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { HI_COURTS_FIXTURES } from '../../__fixtures__/hi/courts/index.ts';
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
  APPELLATE_AND_CIRCUIT_JUDGES,
  COMMISSION_BAR_MEMBERS,
  DISTRICT_FAMILY_JUDGES,
  DISTRICT_JUDGES,
  HI_COURTS_BASES,
  JUDGES_TERM,
  JUDICIAL_POWER,
  PER_DIEM_JUDGES,
  RETENTION,
  hiCourtsPart,
} from './courts.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('HI', hiCourtsPart);

const SUITE: StateSuiteInput = {
  state: 'HI',
  rules,
  fixtures: HI_COURTS_FIXTURES,
  // The part gives no track, so no (track set, track) pair is exercised and none is declared.
  declaredRules: [],
  officialHosts: ['elections.hawaii.gov', 'lrb.hawaii.gov', 'courts.state.hi.us'],
  // No court office of Hawaii is on any ballot.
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
 * A circuit judge asked about on the ids another family of Hawaii declares: the courts part owns no
 * id, so the part alone answers nothing for it.
 */
const CIRCUIT_JUDGE: OfficeRef = {
  state: 'HI',
  templateKey: 'circuit-court-judge',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'state',
  countyGeoid: null,
  partisan: null,
  schedule: 'hi_general',
  trackSet: 'hi_nonpartisan',
  staggerGroup: null,
  termYears: 10,
  payAnnualCents: null,
  population: null,
  derivedCycle: null,
};

/** The 2024 and 2026 primary and general election days a caller may ask about. */
const ASKED: readonly ContestRef[] = [
  { date: '2024-08-10', kind: 'primary', party: null },
  { date: '2024-11-05', kind: 'general', party: null },
  { date: '2026-08-08', kind: 'primary', party: null },
  { date: '2026-11-03', kind: 'general', party: null },
];

describe('Hawaii courts part', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      // No court office of Hawaii is elected (Haw. Const. art. VI, § 3), so no official calendar
      // publishes a date of the family (D-380): no fixture, no case and no declaration, and every
      // check but the cycle check passes on that empty set.
      expect(HI_COURTS_FIXTURES).toEqual([]);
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
        expect(rules.contests({ office: CIRCUIT_JUDGE, year })).toEqual([]);
      }
    });
    expect(await checkZoneProof(SUITE)).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    // The pipeline's family test checks that data/templates/hi/courts.yaml names no id either.
    expect(hiCourtsPart.family).toBe('courts');
    expect(hiCourtsPart.schedules).toEqual([]);
    expect(hiCourtsPart.trackSets).toEqual([]);
    for (const id of [...hiCourtsPart.schedules, ...hiCourtsPart.trackSets]) {
      expect(id).toMatch(/^hi_court_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual([]);
    expect(rules.trackSets).toEqual([]);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const contests = [
        ...ASKED,
        ...HI_COURTS_FIXTURES.flatMap((f) => f.cases.map((c) => c.contest)),
      ];
      for (const contest of contests) {
        const kinds = rules.filingTracks({ office: CIRCUIT_JUDGE, contest }).map((t) => t.track);
        expect(new Set(kinds).size).toBe(kinds.length);
        expect(kinds).toEqual([]);
        expect(rules.certificationDate({ office: CIRCUIT_JUDGE, contest })).toBeNull();
      }
    });
  });

  it('run plans pass the shared check', () => {
    expect(hiCourtsPart.runPlanOfficeTypes).toEqual([]);
    let answered = 0;
    for (const officeTypeId of FAMILY_TYPES) {
      for (const track of [...TRACKS, null]) {
        for (const plan of [
          rules.runPlan(officeTypeId, track, '2026-01-05'),
          hiCourtsPart.runPlan(officeTypeId, track, '2026-01-05'),
        ]) {
          if (plan !== null) {
            answered += 1;
            assertRunPlanTemplate(plan, 'HI');
          }
        }
      }
    }
    // No court office files papers, so the part gives no run plan and the API keeps the generic one.
    expect(answered).toBe(0);
  });

  it('no court office of Hawaii is elected', () => {
    for (const basis of HI_COURTS_BASES) {
      expect(basis.sourceUrl.startsWith('https://')).toBe(true);
      expect(['lrb.hawaii.gov', 'www.courts.state.hi.us']).toContain(
        new URL(basis.sourceUrl).hostname,
      );
      expect(basis.quote.length).toBeGreaterThan(20);
    }
    for (const basis of HI_COURTS_BASES.filter((b) => b !== DISTRICT_FAMILY_JUDGES)) {
      expect(new URL(basis.sourceUrl).hostname).toBe('lrb.hawaii.gov');
      expect(basis.citation).toMatch(/^Haw\. Const\. art\. VI, § [1-4]$/);
    }
    expect(JUDICIAL_POWER.quote).toContain('one supreme court, one intermediate appellate court');
    expect(APPELLATE_AND_CIRCUIT_JUDGES.quote).toContain(
      'The governor, with the consent of the senate',
    );
    expect(DISTRICT_JUDGES.quote).toContain('fill a vacancy in the district courts by appointing');
    expect(PER_DIEM_JUDGES.quote).toContain('appoint per diem district court judges');
    expect(DISTRICT_FAMILY_JUDGES.quote).toContain('district and district family court');
    expect(JUDGES_TERM.quote).toContain('shall be ten years');
    expect(RETENTION.quote).toContain('the commission shall renew the term of office');
    expect(COMMISSION_BAR_MEMBERS.quote).toContain('bar of the State shall elect two');
  });

  it('a direct call names an id the part does not declare and throws', () => {
    const holidays = (year: number) => ({ state: 'HI', year, holidays: [] });
    const [contest] = ASKED;
    if (contest === undefined) {
      throw new Error('no contest asked');
    }
    expect(() => hiCourtsPart.contests({ office: CIRCUIT_JUDGE, year: 2026 }, holidays)).toThrow(
      new RangeError('HI courts: unknown schedule hi_general'),
    );
    expect(() => hiCourtsPart.filingTracks({ office: CIRCUIT_JUDGE, contest }, holidays)).toThrow(
      new RangeError('HI courts: unknown track set hi_nonpartisan'),
    );
    expect(() =>
      hiCourtsPart.certificationDate({ office: CIRCUIT_JUDGE, contest }, holidays),
    ).toThrow(new RangeError('HI courts: unknown schedule hi_general'));
  });
});
