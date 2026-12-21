// Delaware's courts part alone (D-951), on the federal holiday list: the empty fixture set through
// the shared checker, and the part's own cases from the sections it quotes.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { DE_COURTS_FIXTURES } from '../../__fixtures__/de/courts/index.ts';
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
  ALDERMAN_APPOINTED_BY_GOVERNOR,
  ALDERMAN_APPOINTED_BY_TOWN,
  CHIEF_MAGISTRATE,
  CHIEF_REGISTER_IN_CHANCERY,
  COMMON_PLEAS_JUDGES,
  COMMON_PLEAS_SIZE,
  DE_COURTS_BASES,
  FAMILY_COURT_COMMISSIONERS,
  FAMILY_COURT_JUDGES,
  FAMILY_COURT_SIZE,
  JUDGES_APPOINTED,
  JUDGES_NEXT_TERM,
  JUDICIAL_POWER,
  JUSTICES_OF_THE_PEACE_APPOINTED,
  JUSTICES_OF_THE_PEACE_NUMBER,
  JUSTICES_OF_THE_PEACE_TERMS,
  PROTHONOTARIES,
  REGISTERS_COURT,
  SUPERIOR_COURT_COMMISSIONERS,
  SUPERIOR_COURT_JUDGES,
  SUPREME_COURT,
  SUPREME_COURT_PARTY_BALANCE,
  VICE_CHANCELLORS,
  deCourtsPart,
} from './courts.ts';

/** The part alone, with the federal list: a family other than the statewide one gives none (D-951). */
const rules = partRulesForTest('DE', deCourtsPart);

const SUITE: StateSuiteInput = {
  state: 'DE',
  rules,
  fixtures: DE_COURTS_FIXTURES,
  // The part gives no track, so no (track set, track) pair is exercised and none is declared.
  declaredRules: [],
  officialHosts: ['delcode.delaware.gov', 'charters.delaware.gov', 'elections.delaware.gov'],
  // No court office of Delaware is on any ballot.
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
 * A Superior Court judge asked about on ids another family of Delaware declares: the courts part
 * owns no id, so the part alone answers nothing for it.
 */
const SUPERIOR_COURT_JUDGE: OfficeRef = {
  state: 'DE',
  templateKey: 'superior-court-judge',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'state',
  countyGeoid: null,
  partisan: null,
  schedule: 'de_primary_general',
  trackSet: 'de_partisan',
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

describe('Delaware courts part', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      // No court office of Delaware is elected (Del. Const. art. IV, §§ 3, 29, 30), so no official
      // calendar publishes a date of the family (D-380): no fixture, no case and no declaration,
      // and every check but the cycle check passes on that empty set.
      expect(DE_COURTS_FIXTURES).toEqual([]);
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
    // The pipeline's family test checks that data/templates/de/courts.yaml names no id either.
    expect(deCourtsPart.family).toBe('courts');
    expect(deCourtsPart.schedules).toEqual([]);
    expect(deCourtsPart.trackSets).toEqual([]);
    for (const id of [...deCourtsPart.schedules, ...deCourtsPart.trackSets]) {
      expect(id).toMatch(/^de_court_[a-z0-9_]+$/);
    }
    expect(rules.schedules).toEqual([]);
    expect(rules.trackSets).toEqual([]);
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const contests = [
        ...ASKED,
        ...DE_COURTS_FIXTURES.flatMap((f) => f.cases.map((c) => c.contest)),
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
    expect(deCourtsPart.runPlanOfficeTypes).toEqual([]);
    let answered = 0;
    for (const officeTypeId of FAMILY_TYPES) {
      for (const track of [...TRACKS, null]) {
        for (const plan of [
          rules.runPlan(officeTypeId, track, '2026-01-05'),
          deCourtsPart.runPlan(officeTypeId, track, '2026-01-05'),
        ]) {
          if (plan !== null) {
            answered += 1;
            assertRunPlanTemplate(plan, 'DE');
          }
        }
      }
    }
    // No court office files papers, so the part gives no run plan and the API keeps the generic one.
    expect(answered).toBe(0);
  });

  it('no court office of Delaware is elected', () => {
    for (const basis of DE_COURTS_BASES) {
      expect(basis.sourceUrl.startsWith('https://')).toBe(true);
      expect(['delcode.delaware.gov', 'charters.delaware.gov']).toContain(
        new URL(basis.sourceUrl).hostname,
      );
      expect(basis.citation).toMatch(
        /^(Del\. Const\. art\. IV, § \d+(\([a-z]\)(\(\d\))?)?|10 Del\. C\. § \d+(\([a-z]\))?|Charter of the City of (Rehoboth Beach|Lewes), § \d+A?\([a-z]\))$/,
      );
      expect(basis.quote.length).toBeGreaterThan(20);
    }
    expect(JUDICIAL_POWER.quote).toContain(
      "a Supreme Court, a Superior Court, a Court of Chancery, a Family Court, a Court of Common Pleas, a Register's Court, Justices of the Peace",
    );
    expect(SUPREME_COURT.quote).toContain('There shall be 5 Justices of the Supreme Court');
    expect(JUDGES_APPOINTED.quote).toContain(
      'shall be appointed by the Governor, by and with the consent of a majority of all the members elected to the Senate, for a term of 12 years each',
    );
    expect(JUDGES_NEXT_TERM.quote).toContain(
      'until the incumbent, or a new appointee, is confirmed and takes the oath of office for the next term',
    );
    expect(SUPREME_COURT_PARTY_BALANCE.quote).toContain('shall be of 1 major political party');
    expect(JUSTICES_OF_THE_PEACE_TERMS.quote).toContain(
      'There shall be appointed such number of persons to the Office of Justice of the Peace',
    );
    expect(JUSTICES_OF_THE_PEACE_APPOINTED.quote).toContain(
      'Justices of the Peace and the judges of such courts as the General Assembly may establish',
    );
    expect(JUSTICES_OF_THE_PEACE_APPOINTED.quote).toContain('shall be appointed by the Governor');
    expect(REGISTERS_COURT.quote).toContain("shall respectively hold the Register's Court");
    expect(CHIEF_REGISTER_IN_CHANCERY.quote).toContain(
      'The Court of Chancery shall appoint a Chief Register in Chancery',
    );
    expect(PROTHONOTARIES.quote).toContain('The Superior Court shall appoint a Prothonotary');
    expect(VICE_CHANCELLORS.quote).toContain(
      'the Court of Chancery consists of 6 Vice-Chancellors',
    );
    expect(SUPERIOR_COURT_JUDGES.quote).toContain('at least 14 judges and no more than 16 judges');
    expect(SUPERIOR_COURT_COMMISSIONERS.quote).toContain(
      'The Governor may appoint, with the consent of a majority of all members elected to the Senate',
    );
    expect(FAMILY_COURT_JUDGES.quote).toContain('shall be for a term of 12 years');
    expect(FAMILY_COURT_SIZE.quote).toBe(
      'The Court shall be composed of 19 Judges of equal judicial authority.',
    );
    expect(FAMILY_COURT_COMMISSIONERS.quote).toContain(
      'suitable persons to act as Commissioners of the Family Court',
    );
    expect(COMMON_PLEAS_SIZE.quote).toBe('The Court shall consist of 9 Judges.');
    expect(COMMON_PLEAS_JUDGES.quote).toContain('shall appoint the Judges of the Court');
    expect(JUSTICES_OF_THE_PEACE_NUMBER.quote).toContain('no more than the following number');
    expect(CHIEF_MAGISTRATE.quote).toContain('shall serve as Chief Magistrate');
    expect(ALDERMAN_APPOINTED_BY_GOVERNOR.quote).toContain(
      'appointed by the Governor and confirmed by the Delaware State Senate',
    );
    expect(ALDERMAN_APPOINTED_BY_TOWN.quote).toContain(
      'may appoint some suitable person to act as Alderman',
    );
  });

  it('a direct call names an id the part does not declare and throws', () => {
    const holidays = (year: number) => ({ state: 'DE', year, holidays: [] });
    const [contest] = ASKED;
    if (contest === undefined) {
      throw new Error('no contest asked');
    }
    expect(() =>
      deCourtsPart.contests({ office: SUPERIOR_COURT_JUDGE, year: 2026 }, holidays),
    ).toThrow(new RangeError('DE courts: unknown schedule de_primary_general'));
    expect(() =>
      deCourtsPart.filingTracks({ office: SUPERIOR_COURT_JUDGE, contest }, holidays),
    ).toThrow(new RangeError('DE courts: unknown track set de_partisan'));
    expect(() =>
      deCourtsPart.certificationDate({ office: SUPERIOR_COURT_JUDGE, contest }, holidays),
    ).toThrow(new RangeError('DE courts: unknown schedule de_primary_general'));
  });
});
