// Idaho's school and education part alone (D-950): its fixtures through the shared checker with the
// federal holiday list, and its own cases worked by hand from Idaho Code 33-503, 33-2106, 34-601,
// 34-702A, 34-704, 34-708, 34-1404, 34-1405A, 34-1407 and 34-116 and from the published calendars
// and notices of 2024 to 2027.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  ID_SCHOOLS_DECLARED_RULES,
  ID_SCHOOLS_FIXTURES,
} from '../../__fixtures__/id/schools/index.ts';
import { COLLEGE_TRUSTEE, SUPERINTENDENT, TRUSTEE } from '../../__fixtures__/id/schools/offices.ts';
import { FRIDAY, MONDAY, daysBefore, novemberElectionDay, weekdayOf } from '../../dates.ts';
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
import type { ContestRef, IsoDate, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  ID_SCHOOL_COLLEGE,
  ID_SCHOOL_PARTISAN,
  ID_SCHOOL_PRIMARY_PARTIES,
  ID_SCHOOL_TRUSTEE,
  idSchoolsPart,
  primaryDay,
} from './schools.ts';

/** The part alone with the federal list: a family other than the statewide one gives no holidays. */
const rules = partRulesForTest('ID', idSchoolsPart);

const suite: StateSuiteInput = {
  state: 'ID',
  rules,
  fixtures: ID_SCHOOLS_FIXTURES,
  declaredRules: ID_SCHOOLS_DECLARED_RULES,
  officialHosts: ['legislature.idaho.gov', 'voteidaho.gov', 'sos.idaho.gov', 'owyheecounty.net'],
  // School and college trustees are nonpartisan; the Superintendent of Public Instruction is partisan.
  partisanOfficeTypes: ['state-education-board'],
  partyPrimaryExempt: false,
};

const trustee = fixtureOffice('ID', TRUSTEE, 'hand');
const college = fixtureOffice('ID', COLLEGE_TRUSTEE, 'hand');
const superintendent = fixtureOffice('ID', SUPERINTENDENT, 'hand');

function general(date: IsoDate): ContestRef {
  return { date, kind: 'general', party: null };
}

function byTrack(tracks: readonly TrackOut[]): Readonly<Record<string, TrackOut>> {
  return Object.fromEntries(tracks.map((t) => [t.track, t]));
}

describe('ID school and education rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(async () => {
      expect([
        ...checkMatchesCalendar(suite),
        ...checkCitesStatute(suite),
        ...checkValidFrom(suite),
        ...checkThreeYearsAndRoll(suite),
        ...checkOfficialSource(suite),
        ...checkCyclesPresent(suite),
        ...checkPartyAndIndependent(suite),
        ...(await checkZoneProof(suite)),
      ]).toEqual([]);
    });
  });

  it('ids carry the family prefix', () => {
    // That the fragment names each of them is the expansion test's case.
    expect(idSchoolsPart.schedules).toEqual([
      ID_SCHOOL_TRUSTEE,
      ID_SCHOOL_COLLEGE,
      ID_SCHOOL_PARTISAN,
    ]);
    expect(idSchoolsPart.trackSets).toEqual([ID_SCHOOL_TRUSTEE, ID_SCHOOL_PARTISAN]);
    for (const id of [...idSchoolsPart.schedules, ...idSchoolsPart.trackSets]) {
      expect(id.startsWith('id_school_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of ID_SCHOOLS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const office = fixtureOffice('ID', fixtureCase.office, fixtureCase.id);
        const kinds = rules
          .filingTracks({ office, contest: fixtureCase.contest })
          .map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
      for (const contest of fixture.contests) {
        const office = fixtureOffice('ID', contest.office, contest.id);
        for (const out of rules.contests({ office, year: contest.year })) {
          const kinds = rules.filingTracks({ office, contest: out }).map((t) => t.track);
          expect(new Set(kinds).size, `${contest.id} ${out.date}`).toBe(kinds.length);
        }
      }
    }
  });

  it('trustees elect in odd Novembers and college trustees in even Novembers', () => {
    // 33-503(1): the Tuesday after the first Monday in November of odd years; 33-2106(2): even years.
    expect(
      rules.contests({ office: trustee, year: 2025 }).map((c) => [c.date, c.kind, c.party]),
    ).toEqual([['2025-11-04', 'general', null]]);
    expect(rules.contests({ office: trustee, year: 2026 })).toEqual([]);
    expect(rules.contests({ office: trustee, year: 2027 }).map((c) => c.date)).toEqual([
      '2027-11-02',
    ]);
    expect(rules.contests({ office: college, year: 2026 }).map((c) => c.date)).toEqual([
      '2026-11-03',
    ]);
    expect(rules.contests({ office: college, year: 2027 })).toEqual([]);
    expect(rules.contests({ office: college, year: 2028 }).map((c) => c.date)).toEqual([
      '2028-11-07',
    ]);
    // The part serves trustee elections from 2025 and college elections from 2024.
    expect(rules.contests({ office: trustee, year: 2023 })).toEqual([]);
    expect(rules.contests({ office: college, year: 2022 })).toEqual([]);
  });

  it('the nominating petition, write-in and withdrawal days', () => {
    // 2027: the twelfth Monday before Tuesday 2 November is 16 August; the tenth Friday 27 August;
    // the ninth Friday 3 September (34-1404(4), 34-1407(1), 34-1405A).
    const tracks = byTrack(rules.filingTracks({ office: trustee, contest: general('2027-11-02') }));
    const petition = tracks['nonpartisan'];
    expect([
      petition?.opensOn?.value,
      petition?.closesOn.value,
      petition?.closesTime?.value,
      petition?.petitionDue?.value,
      petition?.withdrawalDeadline?.value,
    ]).toEqual(['2027-08-16', '2027-08-27', '17:00', '2027-08-27', '2027-09-03']);
    expect(petition?.signatures?.value).toEqual({ kind: 'fixed', count: 5 });
    expect(petition?.fee?.value).toEqual({ kind: 'none' });
    expect(petition?.whereToFile?.value).toBe('the county clerk');
    expect(petition?.closesOn.citation.citation).toBe('Idaho Code § 34-1404(4)');
    expect([tracks['write_in']?.closesOn.value, tracks['write_in']?.closesTime?.value]).toEqual([
      '2027-09-03',
      '17:00',
    ]);
    expect(tracks['write_in']?.signatures?.value).toEqual({ kind: 'none' });
    expect(tracks['write_in']?.withdrawalDeadline?.value).toBe('2027-09-03');
    // Before 2026 S1376 the petition was filed with the district's own clerk.
    const before = byTrack(rules.filingTracks({ office: trustee, contest: general('2025-11-04') }));
    expect(before['nonpartisan']?.whereToFile?.value).toBe(
      'the clerk of the political subdivision',
    );
    // A community college trustee files on the same track set.
    const collegeTracks = rules.filingTracks({ office: college, contest: general('2026-11-03') });
    expect(collegeTracks.map((t) => [t.track, t.closesOn.value])).toEqual([
      ['nonpartisan', '2026-08-28'],
      ['write_in', '2026-09-04'],
    ]);
  });

  it('the trustee days fall on their weekdays every year', () => {
    for (let year = 2025; year <= 2060; year++) {
      const election = novemberElectionDay(year);
      const tracks = byTrack(rules.filingTracks({ office: trustee, contest: general(election) }));
      expect(weekdayOf(tracks['nonpartisan']?.opensOn?.value ?? ''), String(year)).toBe(MONDAY);
      expect(weekdayOf(tracks['nonpartisan']?.closesOn.value ?? ''), String(year)).toBe(FRIDAY);
      expect(tracks['write_in']?.closesOn.value, String(year)).toBe(daysBefore(election, 60));
    }
  });

  it('only the November election day has trustee tracks, from 2025 H0278', () => {
    expect(rules.filingTracks({ office: trustee, contest: general('2026-05-19') })).toEqual([]);
    expect(
      rules.filingTracks({
        office: trustee,
        contest: { date: '2027-11-02', kind: 'primary', party: null },
      }),
    ).toEqual([]);
    // The 2024 college election ran under the text H0278 replaced, which the part does not serve.
    expect(rules.filingTracks({ office: college, contest: general('2024-11-05') })).toEqual([]);
  });

  it('the superintendent runs at the even-year primaries and general', () => {
    const contests = rules.contests({ office: superintendent, year: 2026 });
    expect(contests.map((c) => [c.date, c.kind, c.party])).toEqual([
      ['2026-05-19', 'primary', 'democratic'],
      ['2026-05-19', 'primary', 'republican'],
      ['2026-11-03', 'general', null],
    ]);
    expect(rules.contests({ office: superintendent, year: 2027 })).toEqual([]);
    expect(rules.contests({ office: superintendent, year: 2024 })).toEqual([]);
    expect(primaryDay(2030)).toBe('2030-05-21');
    expect(ID_SCHOOL_PRIMARY_PARTIES.value).toEqual(['democratic', 'republican']);
    expect(ID_SCHOOL_PRIMARY_PARTIES.citation.sourceUrl).toContain('canvass_report_2026_primary');
  });

  it('the 2026 declaration window', () => {
    // 34-704(2): the thirteenth Monday (23 February) to 5 p.m. on the twelfth Friday (27 February)
    // before Tuesday 19 May 2026; write-ins by the eleventh Friday (6 March); withdrawal the same.
    const primary: ContestRef = { date: '2026-05-19', kind: 'primary', party: 'republican' };
    const tracks = byTrack(rules.filingTracks({ office: superintendent, contest: primary }));
    const party = tracks['party_primary'];
    expect([
      party?.opensOn?.value,
      party?.closesOn.value,
      party?.closesTime?.value,
      party?.withdrawalDeadline?.value,
      party?.whereToFile?.value,
    ]).toEqual(['2026-02-23', '2026-02-27', '17:00', '2026-03-06', 'the secretary of state']);
    // Idaho Code § 34-613(4): $200 filing fee, or 1,000-signature petition in lieu (§ 34-626(a)).
    expect(party?.fee?.value).toEqual({ kind: 'fixed', cents: 20_000 });
    expect(party?.fee?.citation.citation).toBe('Idaho Code § 34-613(4)');
    expect(party?.signatures?.value).toEqual({ kind: 'none' });
    expect(party?.alternatives).toEqual([
      {
        kind: 'petition_in_lieu_of_fee',
        signatures: expect.objectContaining({ value: { kind: 'fixed', count: 1000 } }),
      },
    ]);
    expect(tracks['write_in']?.closesOn.value).toBe('2026-03-06');
    expect(tracks['write_in']?.fee?.value).toEqual({ kind: 'fixed', cents: 20_000 });
    expect(tracks['write_in']?.signatures?.value).toEqual({ kind: 'none' });
    expect(tracks['write_in']?.withdrawalDeadline?.value).toBe('2026-03-06');
  });

  it('an independent superintendent files in the same window with 1,000 signatures', () => {
    const tracks = byTrack(
      rules.filingTracks({ office: superintendent, contest: general('2026-11-03') }),
    );
    const independent = tracks['independent'];
    expect([
      independent?.opensOn?.value,
      independent?.closesOn.value,
      independent?.petitionDue?.value,
      independent?.withdrawalDeadline?.value,
    ]).toEqual(['2026-02-23', '2026-02-27', '2026-02-27', '2026-09-04']);
    expect(independent?.signatures?.value).toEqual({ kind: 'fixed', count: 1000 });
    expect(independent?.fee?.value).toEqual({ kind: 'fixed', cents: 20_000 });
    expect(independent?.alternatives[0]?.signatures.value).toEqual({ kind: 'fixed', count: 1000 });
    expect(Object.keys(tracks).sort()).toEqual(['independent', 'write_in']);
  });

  it('a filing day on a holiday moves to the day following (34-116)', () => {
    // 2034: the thirteenth Monday before 16 May is 20 February, Washington's Birthday.
    const tracks = byTrack(
      rules.filingTracks({
        office: superintendent,
        contest: { date: '2034-05-16', kind: 'primary', party: 'democratic' },
      }),
    );
    expect([
      tracks['party_primary']?.opensOn?.value,
      tracks['party_primary']?.closesOn.value,
    ]).toEqual(['2034-02-21', '2034-02-24']);
  });

  it('no certification date: no canvass section read gives one', () => {
    expect(rules.certificationDate({ office: trustee, contest: general('2027-11-02') })).toBeNull();
  });

  it('run plans pass the shared check', () => {
    expect(idSchoolsPart.runPlanOfficeTypes).toEqual([
      'school-board',
      'community-college-board',
      'state-education-board',
    ]);
    const cases = [
      ['school-board', 'nonpartisan', '2027-01-01'],
      ['community-college-board', 'nonpartisan', '2026-01-01'],
      ['state-education-board', 'party_primary', '2026-02-23'],
      ['state-education-board', 'independent', '2026-02-23'],
    ] as const;
    for (const [type, track, on] of cases) {
      const template = rules.runPlan(type, track, on);
      expect(template, `${type} ${track}`).not.toBeNull();
      if (template !== null) {
        expect(() => {
          assertRunPlanTemplate(template, 'ID');
        }).not.toThrow();
        expect(template.steps.map((s) => [s.id, s.anchor])).toEqual([
          ['check_eligibility', null],
          ['choose_ballot_line', null],
          ['collect_signatures', 'petition_due'],
          ['prepare_declaration', 'closes_on'],
          ['pay_filing_fee', 'closes_on'],
          ['file_paperwork', 'closes_on'],
          ['confirm_on_ballot', null],
        ]);
      }
    }
    expect(
      rules.runPlan('school-board', 'write_in', '2027-01-01')?.steps[5]?.note?.ruleCitation,
    ).toBe('Idaho Code § 34-1407(1)');
    expect(rules.runPlan('school-board', 'nonpartisan', '2025-06-30')).toBeNull();
    expect(rules.runPlan('state-education-board', 'party_primary', '2025-12-31')).toBeNull();
    expect(rules.runPlan('state-house', 'party_primary', '2026-02-23')).toBeNull();
  });

  it('run plan for a school trustee', () => {
    const template = rules.runPlan('school-board', 'nonpartisan', '2027-01-01');
    expect(template).not.toBeNull();
    if (template !== null) {
      assertRunPlanTemplate(template, 'ID');
      expect(template.steps[2]?.note?.ruleCitation).toBe('Idaho Code § 34-1404(1)');
      expect(template.steps[3]?.note?.ruleCitation).toBe('Idaho Code § 34-1404(4)');
    }
  });

  it('run plan for a party-primary filer', () => {
    const template = rules.runPlan('state-education-board', 'party_primary', '2026-02-23');
    expect(template).not.toBeNull();
    if (template !== null) {
      assertRunPlanTemplate(template, 'ID');
      expect(template.steps[3]?.note?.ruleCitation).toBe('Idaho Code § 34-704(2)');
    }
  });

  it('an id the part does not own throws', () => {
    const holidays = (year: number) => rules.holidays(year);
    expect(() =>
      idSchoolsPart.contests(
        { office: { ...trustee, schedule: 'id_other' }, year: 2027 },
        holidays,
      ),
    ).toThrow(RangeError);
    expect(() =>
      idSchoolsPart.filingTracks(
        { office: { ...trustee, trackSet: 'id_other' }, contest: general('2027-11-02') },
        holidays,
      ),
    ).toThrow(RangeError);
  });

  it('no computed 2028 date in a fixture', () => {
    // data/wave-dates.yaml's ID date, 2028-02-21 (basis computed_from_statute), is the thirteenth
    // Monday before the 2028 primary: never a fixture (D-380). It is Washington's Birthday, so the
    // part opens the window on the day following (34-116).
    const window2028 = byTrack(
      rules.filingTracks({
        office: superintendent,
        contest: { date: primaryDay(2028), kind: 'primary', party: 'republican' },
      }),
    )['party_primary']?.opensOn?.value;
    expect(window2028).toBe('2028-02-22');
    for (const fixture of ID_SCHOOLS_FIXTURES) {
      const text = JSON.stringify(fixture);
      expect(text.includes('2028-02-21'), fixture.source.url).toBe(false);
      expect(/2028-/.test(text), fixture.source.url).toBe(false);
    }
  });
});
