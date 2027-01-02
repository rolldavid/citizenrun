// South Dakota's statewide family part, run alone on the state's holidays (D-951). Every expected date
// is worked by hand from the cited sections and the official calendars, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { SD_STATEWIDE_FIXTURES } from '../../__fixtures__/sd/statewide/index.ts';
import {
  ATTORNEY_GENERAL,
  GOVERNOR,
  PUBLIC_UTILITIES_COMMISSIONER,
  STATE_REPRESENTATIVE,
  STATE_SENATOR,
} from '../../__fixtures__/sd/statewide/offices.ts';
import { evaluateSignatures } from '../../evaluate.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { sdHolidays } from './holidays.ts';
import {
  SD_NO_FILING,
  SD_PENSION_BOARD,
  SD_RUNNING_MATE,
  SD_STATEWIDE_RUN_PLAN_TYPES,
  sdStatewidePart,
} from './statewide.ts';

const rules = partRulesForTest('SD', sdStatewidePart, sdHolidays);

/**
 * One declaration per (track set, track) the fixtures exercise. Each closing day is a Tuesday the
 * statute fixes: the last Tuesday of March (March 25 to 31) before SL 2026, ch 35 and the third
 * (March 15 to 21) after it (12-6-4), and the last Tuesday of April (April 24 to 30; 12-7-1). No
 * holiday of SDCL 1-5-1 falls in March or April, so 12-1-17 never moves them. The first day of
 * circulation, January 1, is not moved by any section (it is not a last day) and is not declared.
 */
const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'sd.sd_partisan.party_primary',
    trackSet: 'sd_partisan',
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'The petition is due on the last (to June 2026) or third Tuesday of March, March 15 to 31; SDCL 1-5-1 names no holiday in March.',
    },
  },
  {
    id: 'sd.sd_partisan.independent',
    trackSet: 'sd_partisan',
    track: 'independent',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'The certificate is due on the last Tuesday of April, April 24 to 30; SDCL 1-5-1 names no holiday in April.',
    },
  },
  {
    id: 'sd.sd_convention.independent',
    trackSet: 'sd_convention',
    track: 'independent',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'The certificate is due on the last Tuesday of April, April 24 to 30; SDCL 1-5-1 names no holiday in April.',
    },
  },
];

runStateRulesSuite({
  state: 'SD',
  rules,
  fixtures: SD_STATEWIDE_FIXTURES,
  declaredRules,
  officialHosts: ['sdsos.gov', 'sdlegislature.gov', 'www.scstatehouse.gov'],
  // The convention offices (attorney-general, secretary-of-state, statewide-executive-other,
  // state-treasurer, oil-gas-land-commission, utility-commission) have no party primary: they keep
  // their independent cases and declared rule (PIPE-rules-fixtures rule 2).
  partisanOfficeTypes: ['governor', 'state-senate', 'state-house'],
  partyPrimaryExempt: false,
});

function office(
  partial: Partial<OfficeRef> &
    Pick<OfficeRef, 'templateKey' | 'officeTypeId' | 'schedule' | 'trackSet'>,
): OfficeRef {
  return {
    state: 'SD',
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: true,
    staggerGroup: null,
    termYears: null,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...partial,
  };
}

const governor = office(GOVERNOR);
const senator = office(STATE_SENATOR);
const attorneyGeneral = office(ATTORNEY_GENERAL);
const commissioner = office(PUBLIC_UTILITIES_COMMISSIONER);
const lieutenant = office({
  templateKey: 'lieutenant-governor',
  officeTypeId: 'statewide-executive-other',
  schedule: SD_RUNNING_MATE,
  trackSet: SD_NO_FILING,
});
const trustees = office({
  templateKey: 'sdrs-elected-trustees',
  officeTypeId: 'pension-board',
  schedule: SD_PENSION_BOARD,
  trackSet: SD_NO_FILING,
  partisan: null,
});

const primary = (date: string, party: string): ContestRef => ({ date, kind: 'primary', party });
const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });

function dates(of: OfficeRef, year: number): string[] {
  return rules.contests({ office: of, year }).map((c) => `${c.date} ${c.kind} ${String(c.party)}`);
}

function allCases() {
  return SD_STATEWIDE_FIXTURES.flatMap((fixture) => fixture.cases);
}

describe('SD statewide part', () => {
  it('the 2026 party petition window', async () => {
    await eachZone(() => {
      const [track] = rules.filingTracks({
        office: governor,
        contest: primary('2026-06-02', 'republican'),
      });
      expect(track?.track).toBe('party_primary');
      // The 2026 calendar: circulation from January 1; petitions by March 31 at five p.m.
      expect(track?.petitionOpens?.value).toBe('2026-01-01');
      expect(track?.closesOn.value).toBe('2026-03-31');
      expect(track?.petitionDue?.value).toBe('2026-03-31');
      expect(track?.closesTime?.value).toBe('17:00');
      expect(track?.closesOn.citation.citation).toBe('SDCL 12-6-4 (before SL 2026, ch 35)');
      expect(track?.closesOn.citation.quote).toContain('by the last Tuesday of March at five p.m.');
      expect(track?.withdrawalDeadline?.value).toBe('2026-04-02');
      expect(track?.whereToFile?.value).toBe('the Secretary of State');
    });
  });

  it('the petition is due on the third Tuesday of March from July 2026', async () => {
    await eachZone(() => {
      // SL 2026, ch 35, § 5, in force from July 1, 2026 (SDCL 2-14-16). March 1, 2030 is a Friday:
      // its Tuesdays are the 5th, 12th, 19th and 26th; the first Thursday after the 19th the 21st.
      const [track] = rules.filingTracks({
        office: senator,
        contest: primary('2030-06-04', 'democratic'),
      });
      expect(track?.closesOn.value).toBe('2030-03-19');
      expect(track?.closesOn.citation.citation).toBe('SDCL 12-6-4');
      expect(track?.closesOn.citation.quote).toContain('third Tuesday of March');
      expect(track?.withdrawalDeadline?.value).toBe('2030-03-21');
      expect(track?.withdrawalDeadline?.citation.citation).toBe('SDCL 12-6-8.1');
    });
  });

  it('signatures are a share of the governor vote', async () => {
    await eachZone(() => {
      const [party] = rules.filingTracks({
        office: governor,
        contest: primary('2026-06-02', 'democratic'),
      });
      expect(party?.signatures?.value).toEqual({
        kind: 'percent_of_votes',
        percent: 1,
        base: 'last_governor',
      });
      expect(party?.signatures?.citation.citation).toBe('SDCL 12-6-7');
      if (party?.signatures !== null && party?.signatures !== undefined) {
        expect(evaluateSignatures(party.signatures.value, { office: governor })).toBeNull();
      }
      // A legislative petition needs one percent or fifty signers, whichever is less: not stated.
      const [member] = rules.filingTracks({
        office: senator,
        contest: primary('2026-06-02', 'democratic'),
      });
      expect(member?.signatures).toBeNull();
      const [certificate] = rules.filingTracks({ office: senator, contest: general('2026-11-03') });
      expect(certificate?.signatures?.value).toEqual({
        kind: 'percent_of_votes',
        percent: 1,
        base: 'last_governor',
      });
      expect(certificate?.signatures?.citation.citation).toBe('SDCL 12-7-1');
    });
  });

  it('convention offices file no primary papers', async () => {
    await eachZone(() => {
      // 12-5-21: the convention nominates; art. IV, § 7: elected with the Governor.
      expect(dates(attorneyGeneral, 2026)).toEqual(['2026-11-03 general null']);
      expect(dates(attorneyGeneral, 2024)).toEqual([]);
      expect(
        rules.filingTracks({
          office: attorneyGeneral,
          contest: primary('2026-06-02', 'republican'),
        }),
      ).toEqual([]);
      const tracks = rules.filingTracks({
        office: attorneyGeneral,
        contest: general('2026-11-03'),
      });
      expect(tracks.map((t) => [t.track, t.closesOn.value])).toEqual([
        ['independent', '2026-04-28'],
      ]);
      expect(tracks[0]?.petitionDue?.value).toBe('2026-04-28');
      // SDCL 12-6-55: first Tuesday in August (August 4, 2026).
      expect(tracks[0]?.withdrawalDeadline?.value).toBe('2026-08-04');
      expect(tracks[0]?.withdrawalDeadline?.citation.citation).toBe('SDCL 12-6-55');
      expect(tracks[0]?.closesOn.citation.citation).toBe('SDCL 12-7-1');
      // 49-1-2: one commissioner at each general election.
      const years = [2026, 2027, 2028, 2029, 2030].filter((y) => dates(commissioner, y).length > 0);
      expect(years).toEqual([2026, 2028, 2030]);
    });
  });

  it('no write-in track', async () => {
    await eachZone(() => {
      // SDCL 12-20-21.2: a write-in vote may not be counted.
      for (const fixtureCase of allCases()) {
        const kinds = rules
          .filingTracks({ office: office(fixtureCase.office), contest: fixtureCase.contest })
          .map((t) => t.track);
        expect(kinds, fixtureCase.id).not.toContain('write_in');
      }
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const fixtureCase of allCases()) {
        const kinds = rules
          .filingTracks({ office: office(fixtureCase.office), contest: fixtureCase.contest })
          .map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    });
  });

  it('elections follow the schedules', async () => {
    await eachZone(() => {
      // 12-2-1: June 2, 2026; 12-6-51.1: eight weeks later, July 28; 12-2-2: November 3.
      expect(dates(governor, 2026)).toEqual([
        '2026-06-02 primary democratic',
        '2026-06-02 primary libertarian',
        '2026-06-02 primary republican',
        '2026-07-28 primary_runoff democratic',
        '2026-07-28 primary_runoff libertarian',
        '2026-07-28 primary_runoff republican',
        '2026-11-03 general null',
      ]);
      expect(dates(governor, 2027)).toEqual([]);
      // The Legislature: every even year, no runoff.
      expect(dates(senator, 2026)).toEqual([
        '2026-06-02 primary democratic',
        '2026-06-02 primary libertarian',
        '2026-06-02 primary republican',
        '2026-11-03 general null',
      ]);
      expect(dates(senator, 2027)).toEqual([]);
      // No official list of an earlier primary's parties was read: the general alone.
      expect(dates(senator, 2024)).toEqual(['2024-11-05 general null']);
      // The lieutenant governor at the general only; the trustees' elections are the board's.
      expect(dates(lieutenant, 2026)).toEqual(['2026-11-03 general null']);
      expect(rules.filingTracks({ office: lieutenant, contest: general('2026-11-03') })).toEqual(
        [],
      );
      expect(dates(trustees, 2026)).toEqual([]);
      // 2030: the first Monday of June is the 3rd, the primary the 4th; the general November 5.
      expect(dates(governor, 2030)[0]).toBe('2030-06-04 primary democratic');
      expect(dates(attorneyGeneral, 2030)).toEqual(['2030-11-05 general null']);
      const representative = office(STATE_REPRESENTATIVE);
      expect(
        rules.filingTracks({ office: representative, contest: { ...general('2026-11-03') } }),
      ).toHaveLength(1);
      expect(
        rules.filingTracks({
          office: governor,
          contest: { date: '2026-07-28', kind: 'primary_runoff', party: 'republican' },
        }),
      ).toEqual([]);
    });
  });

  it('returns the verified 2026 general state canvass date and null for unverified elections', async () => {
    await eachZone(() => {
      const cert2026 = rules.certificationDate({
        office: governor,
        contest: general('2026-11-03'),
      });
      expect(cert2026?.value).toBe('2026-11-10');
      expect(cert2026?.citation.sourceUrl).toContain(
        '2026GeneralElectionStateCanvassandCertificate.pdf',
      );
      // 12-20-47 sets no fixed statutory day for other elections.
      expect(rules.certificationDate({ office: governor, contest: general('2028-11-07') })).toBe(
        null,
      );
    });
  });

  it('holidays carry citations', async () => {
    await eachZone(() => {
      const calendar = sdHolidays(2026);
      for (const holiday of calendar.holidays) {
        expect(holiday.citation.citation).toBe('SDCL 1-5-1');
        expect(holiday.citation.quote.length).toBeGreaterThan(0);
      }
      // July 4, 2026 is a Saturday: the preceding Friday is the holiday.
      expect(calendar.holidays.map((h) => h.date)).toEqual([
        '2026-01-01',
        '2026-01-19',
        '2026-02-16',
        '2026-05-25',
        '2026-06-19',
        '2026-07-03',
        '2026-09-07',
        '2026-10-12',
        '2026-11-11',
        '2026-11-26',
        '2026-12-25',
      ]);
      // June 19, 2022 was a Sunday, observed Monday June 20, before Juneteenth took effect on July 1.
      expect(sdHolidays(2022).holidays.map((h) => h.date)).not.toContain('2022-06-20');
      expect(sdHolidays(2023).holidays.map((h) => h.date)).toContain('2023-06-19');
    });
  });

  it('run plan for a convention nominee', () => {
    const plan = rules.runPlan('attorney-general', null, '2026-03-01');
    expect(plan).not.toBeNull();
    if (plan !== null) {
      assertRunPlanTemplate(plan, 'SD');
      expect(plan.steps.map((s) => [s.id, s.when, s.formKinds])).toEqual([
        ['check_eligibility', 'always', []],
        ['choose_ballot_line', 'partisan', []],
        ['collect_signatures', 'signatures', ['petition']],
        ['prepare_declaration', 'always', ['declaration']],
        ['register_committee', 'always', ['finance_registration']],
        ['pay_filing_fee', 'fee', []],
        ['file_paperwork', 'always', []],
        ['confirm_on_ballot', 'always', []],
      ]);
      const ballotLine = plan.steps.find((s) => s.id === 'choose_ballot_line');
      expect(ballotLine?.note?.ruleCitation).toBe('SDCL 12-5-21');
      expect(ballotLine?.note?.quote).toContain(
        'the delegates selected to participate in the state convention shall nominate candidates for attorney general',
      );
    }
    expect(rules.runPlan('attorney-general', 'party_primary', '2026-03-01')).toBeNull();
  });

  it('run plan for a party-primary filer and for an independent filer', () => {
    const anchors = (track: TrackKind) =>
      rules.runPlan('state-house', track, '2026-03-01')?.steps.map((s) => [s.id, s.anchor]);
    const expected = [
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'closes_on'],
      ['prepare_declaration', 'closes_on'],
      ['register_committee', null],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ];
    expect(anchors('party_primary')).toEqual(expected);
    expect(anchors('independent')).toEqual(expected);
    const party = rules.runPlan('state-house', 'party_primary', '2026-03-01');
    const signatures = party?.steps.find((s) => s.id === 'collect_signatures');
    expect(signatures?.note?.quote).toContain('by the last Tuesday of March at five p.m.');
    const independent = rules.runPlan('governor', 'independent', '2026-03-01');
    expect(independent?.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      'SDCL 12-7-1',
    );
    const committee = independent?.steps.find((s) => s.id === 'register_committee');
    expect(committee?.note?.ruleCitation).toBe('SDCL 12-27-3(2)');
  });

  it('run plans pass the shared check', () => {
    const tracks: (TrackKind | null)[] = [
      'incumbent',
      'party_primary',
      'nonpartisan',
      'independent',
      'write_in',
      null,
    ];
    let checked = 0;
    for (const officeTypeId of SD_STATEWIDE_RUN_PLAN_TYPES) {
      for (const track of tracks) {
        const plan = rules.runPlan(officeTypeId, track, '2026-03-01');
        if (plan !== null) {
          checked += 1;
          expect(() => {
            assertRunPlanTemplate(plan, 'SD');
          }).not.toThrow();
        }
      }
    }
    // Three primary types with party, independent and no track; six convention types with
    // independent and no track.
    expect(checked).toBe(3 * 3 + 6 * 2);
    expect(rules.runPlan('county-clerk', 'party_primary', '2026-03-01')).toBeNull();
    expect(rules.runPlan('governor', 'write_in', '2026-03-01')).toBeNull();
    expect(rules.runPlan('governor', 'party_primary', '2021-12-31')).toBeNull();
  });

  it('ids carry the family prefix', () => {
    for (const id of [...sdStatewidePart.schedules, ...sdStatewidePart.trackSets]) {
      expect(id).toMatch(/^sd_[a-z0-9_]+$/);
      expect(id).not.toMatch(/^sd_(county|muni|school|district|court|party)_/);
    }
  });

  it('no computed 2028 date in a fixture', () => {
    expect(JSON.stringify(SD_STATEWIDE_FIXTURES)).not.toMatch(/2027-|2028-/);
  });
});
