// Texas's special-district part (D-951): its fixtures through the shared checker with Texas's
// holidays, and its own cases worked by hand from Water Code §§ 49.103(b) and 56.064(b) and
// Election Code §§ 67.003 and 144.005. The fragment's offices file under the base's `tx_local`
// track set (Election Code ch. 144), so the part is composed with the base, as the registered
// module composes it.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { TX_SPECIAL_DISTRICTS_FIXTURES } from '../../__fixtures__/tx/special-districts/index.ts';
import {
  MUD_DIRECTORS,
  ODD_YEAR_DRAINAGE_DIRECTORS,
} from '../../__fixtures__/tx/special-districts/offices.ts';
import { composeStateRules } from '../../compose.ts';
import { FRIDAY, SATURDAY, weekdayOf } from '../../dates.ts';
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
import type { RuleDeclaration, StateSuiteInput } from '../../testing/check-fixtures.ts';
import type { ContestRef, OfficeRef } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { txBaseRules } from './base.ts';
import {
  TX_DISTRICT_BOARD_CHOICE,
  TX_DISTRICT_MAY_EVEN,
  TX_DISTRICT_MAY_ODD,
  TX_NOVEMBER_SPECIAL_DISTRICTS,
  mayElectionDay,
  txSpecialDistrictsPart,
} from './special-districts.ts';

const rules = composeStateRules({
  state: 'TX',
  holidays: (year) => txBaseRules.holidays(year),
  parts: [txSpecialDistrictsPart],
  base: txBaseRules,
});

/** The rule the fixtures exercise, declared as the state test declares it. */
const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'tx.tx_local.nonpartisan',
    trackSet: 'tx_local',
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'the 78th day before a May uniform election day (§ 144.005(d)) is a Friday from 12 to 18 February, a day no holiday of § 1.006 reaches; the published calendars of 2022 to 2027 close on that Friday',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'TX',
  rules,
  fixtures: TX_SPECIAL_DISTRICTS_FIXTURES,
  declaredRules,
  officialHosts: ['sos.texas.gov', 'tcss.legis.texas.gov'],
  // Every board of the family is elected on a nonpartisan ballot (Election Code § 144.002).
  partisanOfficeTypes: [],
  partyPrimaryExempt: false,
};

const MUD: OfficeRef = fixtureOffice('TX', MUD_DIRECTORS, 'hand');
const ODD_DRAINAGE: OfficeRef = fixtureOffice('TX', ODD_YEAR_DRAINAGE_DIRECTORS, 'hand');

function may(date: string): ContestRef {
  return { date, kind: 'general', party: null };
}

describe('TX special-district rules', () => {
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

  it('ids carry the family prefix', () => {
    // That the fragment names each id is the expansion test's case.
    const ids = [...txSpecialDistrictsPart.schedules, ...txSpecialDistrictsPart.trackSets];
    expect(ids).toEqual([TX_DISTRICT_MAY_EVEN, TX_DISTRICT_MAY_ODD, TX_DISTRICT_BOARD_CHOICE]);
    for (const id of ids) {
      expect(id.startsWith('tx_district_'), id).toBe(true);
    }
    // None is the base's: composing the part with the base does not throw.
    expect(rules.schedules).toEqual([...txBaseRules.schedules, ...ids]);
  });

  it('one track of each kind', () => {
    for (const fixture of TX_SPECIAL_DISTRICTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = rules
          .filingTracks({
            office: fixtureOffice('TX', fixtureCase.office, fixtureCase.id),
            contest: fixtureCase.contest,
          })
          .map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
        expect(kinds, fixtureCase.id).toEqual(['nonpartisan']);
      }
    }
  });

  it('a district elects on its uniform date', () => {
    // § 49.103(b): the May uniform date of each even year, the first Saturday in May
    // (§ 41.001(a)(2)); § 56.064(b): the first Saturday in May of each odd year.
    expect(rules.contests({ office: MUD, year: 2024 }).map((c) => c.date)).toEqual(['2024-05-04']);
    expect(rules.contests({ office: MUD, year: 2025 })).toEqual([]);
    expect(rules.contests({ office: MUD, year: 2026 }).map((c) => c.date)).toEqual(['2026-05-02']);
    expect(rules.contests({ office: ODD_DRAINAGE, year: 2024 })).toEqual([]);
    expect(rules.contests({ office: ODD_DRAINAGE, year: 2025 }).map((c) => c.date)).toEqual([
      '2025-05-03',
    ]);
    expect(rules.contests({ office: ODD_DRAINAGE, year: 2026 })).toEqual([]);
    const [contest] = rules.contests({ office: MUD, year: 2028 });
    expect(contest).toMatchObject({
      date: '2028-05-06',
      kind: 'general',
      party: null,
      electsOutright: false,
    });
    expect(contest?.dateCitation.citation).toBe('Tex. Water Code § 49.103(b)');
    for (let year = 2022; year <= 2060; year++) {
      expect(weekdayOf(mayElectionDay(year)), String(year)).toBe(SATURDAY);
      expect(mayElectionDay(year).slice(5, 7), String(year)).toBe('05');
      expect(Number(mayElectionDay(year).slice(8)), String(year)).toBeLessThanOrEqual(7);
    }
  });

  it('a board-choice district has the state default or nothing', () => {
    // Local Gov't Code § 326.043(b): a library district elects its trustees each year on an
    // authorized uniform date, May or November, and no statute names which: no contest (D-330).
    const library: OfficeRef = {
      ...MUD,
      templateKey: 'library-district-trustees',
      officeTypeId: 'special-district-other',
      schedule: TX_DISTRICT_BOARD_CHOICE,
      termYears: 2,
    };
    for (let year = 2024; year <= 2030; year++) {
      expect(rules.contests({ office: library, year }), String(year)).toEqual([]);
    }
    expect(rules.certificationDate({ office: library, contest: may('2026-05-02') })).toBeNull();
    // A schedule the part does not declare is not answered.
    expect(() =>
      txSpecialDistrictsPart.contests(
        { office: { ...MUD, schedule: 'tx_district_unknown' }, year: 2026 },
        (year) => txBaseRules.holidays(year),
      ),
    ).toThrow(RangeError);
  });

  it('filing closes on the 78th day before the May election at 5 p.m.', () => {
    const [track] = rules.filingTracks({ office: MUD, contest: may('2028-05-06') });
    // 6 May 2028 less 78 days is Friday 18 February 2028; the first day is 30 days earlier.
    expect(track?.closesOn.value).toBe('2028-02-18');
    expect(weekdayOf('2028-02-18')).toBe(FRIDAY);
    expect(track?.opensOn?.value).toBe('2028-01-19');
    expect(track?.closesTime?.value).toBe('17:00');
    expect(track?.whereToFile?.value).toBe(
      "the secretary of the political subdivision's governing body or, if the governing body has no secretary, the governing body's presiding officer",
    );
  });

  it('no closing hour without a source', () => {
    for (const fixture of TX_SPECIAL_DISTRICTS_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const tracks = rules.filingTracks({
          office: fixtureOffice('TX', fixtureCase.office, fixtureCase.id),
          contest: fixtureCase.contest,
        });
        for (const track of tracks) {
          if (track.closesTime !== null) {
            expect(track.closesTime.citation.quote, fixtureCase.id).toMatch(/5 p\.m\./);
          }
        }
      }
    }
  });

  it('the canvass is the 11th day after the election', () => {
    // § 67.003(b): a Saturday election's 11th day is a Wednesday, which no holiday of § 1.006 takes.
    const cert = rules.certificationDate({ office: MUD, contest: may('2026-05-02') });
    expect(cert?.value).toBe('2026-05-13');
    expect(cert?.citation.citation).toBe('Tex. Elec. Code § 67.003(b)');
    expect(
      rules.certificationDate({ office: ODD_DRAINAGE, contest: may('2027-05-01') })?.value,
    ).toBe('2027-05-12');
    // A date that is not the schedule's election has none.
    expect(rules.certificationDate({ office: MUD, contest: may('2027-05-01') })).toBeNull();
  });

  it('run plans pass the shared check', () => {
    for (const officeTypeId of txSpecialDistrictsPart.runPlanOfficeTypes) {
      for (const track of ['nonpartisan', null] as const) {
        for (const on of ['2022-01-19', '2026-01-14', '2028-02-18']) {
          const template = rules.runPlan(officeTypeId, track, on);
          expect(template, `${officeTypeId} ${String(track)} ${on}`).not.toBeNull();
          if (template !== null) {
            assertRunPlanTemplate(template, 'TX');
          }
        }
      }
    }
  });

  it('run plan for a district candidate', () => {
    const template = rules.runPlan('water-district-board', 'nonpartisan', '2026-01-14');
    expect(template).not.toBeNull();
    if (template === null) {
      return;
    }
    assertRunPlanTemplate(template, 'TX');
    expect(template.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
      ['check_eligibility', 'always', null, []],
      ['choose_ballot_line', 'partisan', null, []],
      ['collect_signatures', 'signatures', 'petition_due', ['petition']],
      ['prepare_declaration', 'always', 'closes_on', ['declaration']],
      ['register_committee', 'always', null, ['finance_registration']],
      ['pay_filing_fee', 'fee', 'closes_on', []],
      ['file_paperwork', 'always', 'closes_on', []],
      ['confirm_on_ballot', 'always', null, []],
    ]);
    expect(template.steps.find((s) => s.id === 'prepare_declaration')?.note?.ruleCitation).toBe(
      'Tex. Elec. Code § 141.031(a)(2); Tex. Elec. Code § 52.031',
    );
    expect(template.steps.every((s) => s.offsetDays === 0 && s.ruleCitation === null)).toBe(true);
  });

  it('a run plan only for the family, its track and its years', () => {
    expect(rules.runPlan('water-district-board', 'party_primary', '2026-01-14')).toBeNull();
    expect(rules.runPlan('water-district-board', 'nonpartisan', '2021-08-31')).toBeNull();
    // Another office type goes to the base's table.
    expect(rules.runPlan('fire-district-board', 'nonpartisan', '2026-01-14')).toEqual(
      txBaseRules.runPlan('fire-district-board', 'nonpartisan', '2026-01-14'),
    );
  });

  it('places the 43 verified November special districts on the even-year November uniform election date', () => {
    expect(TX_NOVEMBER_SPECIAL_DISTRICTS.size).toBe(43);
    for (const unitKey of TX_NOVEMBER_SPECIAL_DISTRICTS) {
      expect(unitKey).toMatch(/^census:\d+$/u);
      const office: OfficeRef = { ...MUD, jurisdictionKey: unitKey };
      const [contest2028] = rules.contests({ office, year: 2028 });
      expect(contest2028, unitKey).toMatchObject({
        date: '2028-11-07',
        kind: 'general',
        party: null,
      });
      expect(contest2028?.dateCitation.citation, unitKey).toBe('Tex. Elec. Code § 41.001(a)(3)');
      expect(rules.contests({ office, year: 2027 }), unitKey).toEqual([]);
    }

    // Spot-check Ector County Utility District and Travis County MUD 2 canvass & filing deadlines.
    const travisMud2: OfficeRef = { ...MUD, jurisdictionKey: 'census:187770' };
    const ectorUd: OfficeRef = { ...MUD, jurisdictionKey: 'census:157368' };
    expect(rules.contests({ office: ectorUd, year: 2028 }).map((c) => c.date)).toEqual([
      '2028-11-07',
    ]);
    const cert = rules.certificationDate({
      office: travisMud2,
      contest: { date: '2028-11-07', kind: 'general', party: null },
    });
    expect(cert?.value).toBe('2028-11-21');
    expect(cert?.citation.citation).toBe('Tex. Elec. Code § 67.003(c)');
    // May election date is not accepted for a November district.
    expect(
      rules.certificationDate({
        office: travisMud2,
        contest: may('2028-05-06'),
      }),
    ).toBeNull();
    // Unlisted MUDs remain on the statutory May even-year schedule.
    const regularMud: OfficeRef = { ...MUD, jurisdictionKey: 'census:218469' };
    expect(rules.contests({ office: regularMud, year: 2028 }).map((c) => c.date)).toEqual([
      '2028-05-06',
    ]);
  });
});
