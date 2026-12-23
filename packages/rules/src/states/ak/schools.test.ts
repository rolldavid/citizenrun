// Alaska's school and education part alone (D-951): its fixtures through the shared checker with the
// federal holidays (the family gives none of the state's), and its own cases worked by hand from
// AS 14.08.071, AS 29.26.020, AS 29.26.040, 6 AAC 27.035 and 6 AAC 27.036.
import { RunPlanTemplateSchema } from '@citizenrun/shared';
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  AK_SCHOOLS_DECLARED_RULES,
  AK_SCHOOLS_FIXTURES,
} from '../../__fixtures__/ak/schools/index.ts';
import { MUNICIPAL_MEMBER, REGIONAL_MEMBER } from '../../__fixtures__/ak/schools/offices.ts';
import { FRIDAY, THURSDAY, TUESDAY, WEDNESDAY, weekdayOf } from '../../dates.ts';
import {
  checkCitesStatute,
  checkCyclesPresent,
  checkMatchesCalendar,
  checkOfficialSource,
  checkPartyAndIndependent,
  checkThreeYearsAndRoll,
  checkValidFrom,
  checkZoneProof,
  fixtureOffice,
} from '../../testing/check-fixtures.ts';
import type { StateSuiteInput } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { AK_SCHOOL_MUNICIPAL, AK_SCHOOL_REAA, akSchoolsPart } from './schools.ts';

const rules = partRulesForTest('AK', akSchoolsPart);

const suite: StateSuiteInput = {
  state: 'AK',
  rules,
  fixtures: AK_SCHOOLS_FIXTURES,
  declaredRules: AK_SCHOOLS_DECLARED_RULES,
  officialHosts: ['elections.alaska.gov', 'akleg.gov'],
  // Every office of the family is on a ballot with no party (no partisan office type).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

const regional = (id = 'regional'): OfficeRef => fixtureOffice('AK', REGIONAL_MEMBER, id);
const municipal = (id = 'municipal'): OfficeRef => fixtureOffice('AK', MUNICIPAL_MEMBER, id);

function tracks(office: OfficeRef, contest: ContestRef): readonly TrackOut[] {
  return rules.filingTracks({ office, contest });
}

function trackOf(office: OfficeRef, contest: ContestRef, kind: TrackOut['track']): TrackOut {
  const found = tracks(office, contest).find((t) => t.track === kind);
  if (found === undefined) {
    throw new Error(`no ${kind} track`);
  }
  return found;
}

/** 2027: October 1 is a Friday, so the first Tuesday in October is October 5. */
const OCTOBER_2027: ContestRef = { date: '2027-10-05', kind: 'general', party: null };

describe('AK school and education rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(async () => {
      expect([
        ...checkMatchesCalendar(suite),
        ...checkCitesStatute(suite),
        ...checkValidFrom(suite),
        ...checkThreeYearsAndRoll(suite),
        ...checkCyclesPresent(suite),
        ...checkOfficialSource(suite),
        ...checkPartyAndIndependent(suite),
        ...(await checkZoneProof(suite)),
      ]).toEqual([]);
    });
  });

  // That each id is named by an entry of data/templates/ak/schools.yaml is asserted in
  // pipeline/stages/pilots/ak.schools.test.ts, which reads the fragment.
  it('ids carry the family prefix', () => {
    expect(akSchoolsPart.schedules).toEqual([AK_SCHOOL_MUNICIPAL, AK_SCHOOL_REAA]);
    expect(akSchoolsPart.trackSets).toEqual([AK_SCHOOL_MUNICIPAL, AK_SCHOOL_REAA]);
    for (const id of [...akSchoolsPart.schedules, ...akSchoolsPart.trackSets]) {
      expect(id.startsWith('ak_school_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of AK_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const office = fixtureOffice('AK', fixtureCase.office, fixtureCase.id);
        const kinds = tracks(office, fixtureCase.contest).map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
        expect(kinds.length, fixtureCase.id).toBeGreaterThan(0);
      }
    }
  });

  it('regional school boards are elected each first Tuesday in October', () => {
    expect(rules.contests({ office: regional(), year: 2027 })).toEqual([
      expect.objectContaining({ ...OCTOBER_2027, electsOutright: false }),
    ]);
    // 2028: October 1 is a Sunday, so Tuesday October 3.
    expect(rules.contests({ office: regional(), year: 2028 }).map((c) => c.date)).toEqual([
      '2028-10-03',
    ]);
    expect(rules.contests({ office: regional(), year: 2027 })[0]?.dateCitation.citation).toBe(
      'AS 14.08.071(b); 6 AAC 27.010',
    );
    // Before the first year the part's rules are read for, there are no contests.
    expect(rules.contests({ office: regional(), year: 2021 })).toEqual([]);
  });

  it("municipal elections on the code's default date", () => {
    // 2025: October 1 is a Wednesday, so the first Tuesday of October is October 7 (AS 29.26.040).
    const contests = rules.contests({ office: municipal(), year: 2025 });
    expect(contests.map((c) => [c.date, c.kind, c.party])).toEqual([
      ['2025-10-07', 'general', null],
    ]);
    expect(weekdayOf('2025-10-07')).toBe(TUESDAY);
    expect(contests[0]?.dateCitation.citation).toBe('AS 29.26.040; AS 29.20.300(a)');
    expect(contests[0]?.dateCitation.quote).toMatch(/unless a different date/);
  });

  it('borough and city school boards file under local ordinance', () => {
    // Nominations are as each governing body provides by ordinance (AS 29.26.020(a)).
    expect(tracks(municipal(), { date: '2025-10-07', kind: 'general', party: null })).toEqual([]);
  });

  it('a regional school board candidate declares by the first Friday of August', () => {
    // 2027: August 1 is a Sunday, so the first Friday is August 6; October 5 less 48 days is
    // Wednesday, August 18 (6 AAC 27.035(b), (e)).
    const declaration = trackOf(regional(), OCTOBER_2027, 'nonpartisan');
    expect([declaration.closesOn.value, declaration.withdrawalDeadline?.value]).toEqual([
      '2027-08-06',
      '2027-08-18',
    ]);
    expect(weekdayOf('2027-08-06')).toBe(FRIDAY);
    expect(weekdayOf('2027-08-18')).toBe(WEDNESDAY);
    expect(declaration.closesTime).toBeNull();
    expect(declaration.fee?.value).toEqual({ kind: 'none' });
    expect(declaration.whereToFile?.value).toMatch(/director of elections/);
    // A contest that is not the October election takes no filing.
    expect(tracks(regional(), { date: '2027-11-02', kind: 'general', party: null })).toEqual([]);
  });

  it('write-in for the regional election', () => {
    // Five days before Tuesday, October 5, 2027 is Thursday, September 30 (6 AAC 27.036(b), (c)).
    const writeIn = trackOf(regional(), OCTOBER_2027, 'write_in');
    expect([writeIn.closesOn.value, writeIn.withdrawalDeadline?.value]).toEqual([
      '2027-09-30',
      '2027-09-30',
    ]);
    expect(weekdayOf('2027-09-30')).toBe(THURSDAY);
    expect(writeIn.fee?.value).toEqual({ kind: 'none' });
    expect(writeIn.whereToFile?.value).toBe('the director of elections');
  });

  it('no certification date is computed', () => {
    for (const office of [regional(), municipal()]) {
      expect(rules.certificationDate({ office, contest: OCTOBER_2027 })).toBeNull();
    }
  });

  it('no closing hour without a source', () => {
    // 6 AAC 27.035 and 27.036 name "close of business" and no hour.
    for (const fixture of AK_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const office = fixtureOffice('AK', fixtureCase.office, fixtureCase.id);
        for (const track of tracks(office, fixtureCase.contest)) {
          expect(track.closesTime, fixtureCase.id).toBeNull();
        }
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(akSchoolsPart.runPlanOfficeTypes).toEqual(['school-board']);
    for (const track of ['nonpartisan', 'write_in'] as const) {
      const t = rules.runPlan('school-board', track, '2026-01-15');
      expect(t, track).not.toBeNull();
      if (t !== null) {
        expect(RunPlanTemplateSchema.safeParse(t).success, track).toBe(true);
        expect(() => {
          assertRunPlanTemplate(t, 'AK');
        }).not.toThrow();
      }
    }
    expect(rules.runPlan('school-board', 'party_primary', '2026-01-15')).toBeNull();
    expect(rules.runPlan('school-board', null, '2026-01-15')).toBeNull();
    expect(rules.runPlan('university-regent', 'nonpartisan', '2026-01-15')).toBeNull();
  });

  it('run plan for a regional school board filer and a write-in filer', () => {
    const declaration = rules.runPlan('school-board', 'nonpartisan', '2026-01-15');
    expect(declaration?.steps.map((s) => [s.id, s.anchor])).toEqual([
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ]);
    expect(declaration?.steps.find((s) => s.id === 'file_paperwork')?.note?.ruleCitation).toBe(
      '6 AAC 27.035(b)',
    );
    const writeIn = rules.runPlan('school-board', 'write_in', '2026-01-15');
    expect(writeIn?.steps.find((s) => s.id === 'file_paperwork')?.note?.ruleCitation).toBe(
      '6 AAC 27.036(b)',
    );
    expect(writeIn?.steps.find((s) => s.id === 'check_eligibility')?.note?.ruleCitation).toBe(
      'AS 14.08.041(b); AS 14.12.080',
    );
  });

  it('no computed date in a fixture', () => {
    // D-380: data/wave-dates.yaml holds no Alaska row; no fixture holds a 2027 or 2028 date, which
    // no calendar in reach has published.
    for (const fixture of AK_SCHOOLS_FIXTURES) {
      const text = JSON.stringify(fixture);
      expect(text, fixture.source.url).not.toMatch(/202[78]-\d\d-\d\d/);
    }
  });
});
