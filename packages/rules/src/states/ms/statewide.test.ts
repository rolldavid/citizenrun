// Mississippi's statewide family part, run alone on the state's holidays (D-951). Every expected date
// is worked by hand from the cited sections and the official calendars, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { MS_STATEWIDE_FIXTURES } from '../../__fixtures__/ms/statewide/index.ts';
import {
  GOVERNOR,
  PSC_NORTHERN,
  STATE_REPRESENTATIVE,
  STATE_SENATOR,
  US_REPRESENTATIVE,
} from '../../__fixtures__/ms/statewide/offices.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { msHolidays } from './holidays.ts';
import {
  MS_PENSION_BOARD,
  MS_PENSION_BOARD_FILING,
  MS_STATEWIDE_RUN_PLAN_TYPES,
  msStatewidePart,
} from './statewide.ts';

const rules = partRulesForTest('MS', msStatewidePart, msHolidays);

/**
 * One declaration per (track set, track) the fixtures exercise. Both are a published roll under Miss.
 * Code Ann. 23-15-299(3): seventy-five days before the 10 March 2026 congressional primary is 25
 * December 2025, Christmas Day (3-3-7(1)), and the 2026 guide publishes 26 December.
 */
const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ms.ms_partisan.party_primary',
    trackSet: 'ms_partisan',
    track: 'party_primary',
    rolled: {
      caseId: 'ms-2026-primary-us-house-party',
      field: 'closesOn',
      unrolled: '2025-12-25',
      direction: 'next_business_day',
    },
  },
  {
    id: 'ms.ms_partisan.independent',
    trackSet: 'ms_partisan',
    track: 'independent',
    rolled: {
      caseId: 'ms-2026-general-us-house-independent',
      field: 'closesOn',
      unrolled: '2025-12-25',
      direction: 'next_business_day',
    },
  },
];

runStateRulesSuite({
  state: 'MS',
  rules,
  fixtures: MS_STATEWIDE_FIXTURES,
  declaredRules,
  officialHosts: ['sos.ms.gov', 'billstatus.ls.state.ms.us'],
  partisanOfficeTypes: [
    'governor',
    'statewide-executive-other',
    'secretary-of-state',
    'attorney-general',
    'state-treasurer',
    'insurance-commissioner',
    'utility-commission',
    'state-senate',
    'state-house',
  ],
  partyPrimaryExempt: false,
});

function office(
  partial: Partial<OfficeRef> &
    Pick<OfficeRef, 'templateKey' | 'officeTypeId' | 'schedule' | 'trackSet'>,
): OfficeRef {
  return {
    state: 'MS',
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: true,
    staggerGroup: null,
    termYears: 4,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...partial,
  };
}

const governor = office(GOVERNOR);
const senator = office(STATE_SENATOR);
const representative = office(STATE_REPRESENTATIVE);
const psc = office(PSC_NORTHERN);
const congress = office(US_REPRESENTATIVE);

function dates(of: OfficeRef, year: number): string[] {
  return rules.contests({ office: of, year }).map((c) => `${c.date} ${c.kind} ${String(c.party)}`);
}

const contest = (date: string, kind: ContestRef['kind'], party: string | null): ContestRef => ({
  date,
  kind,
  party,
});

describe('MS statewide part', () => {
  it('the 2027 cycle has four contests', async () => {
    await eachZone(() => {
      // 23-15-191: the first Tuesday after the first Monday of August (2 August 2027 is the Monday)
      // and four weeks later; Const. sec. 140 and 23-15-193(2): the general and four weeks later.
      expect(dates(governor, 2027)).toEqual([
        '2027-08-03 primary republican',
        '2027-08-03 primary democratic',
        '2027-08-31 primary_runoff republican',
        '2027-08-31 primary_runoff democratic',
        '2027-11-02 general null',
        '2027-11-30 general_runoff null',
      ]);
      expect(rules.contests({ office: governor, year: 2027 }).map((c) => c.kind)).toContain(
        'general_runoff',
      );
    });
  });

  it('a general runoff before HB 291 was for the statewide officers only', async () => {
    await eachZone(() => {
      // 2023: three weeks after 7 November for "the state officers"; none for the Legislature or the
      // commissioners elected by district.
      expect(dates(governor, 2023).at(-1)).toBe('2023-11-28 general_runoff null');
      expect(dates(senator, 2023).at(-1)).toBe('2023-11-07 general null');
      expect(dates(psc, 2023).at(-1)).toBe('2023-11-07 general null');
      // From 1 July 2025 every office of 23-15-193(1) needs a majority.
      expect(dates(senator, 2027).at(-1)).toBe('2027-11-30 general_runoff null');
      expect(dates(psc, 2027).at(-1)).toBe('2027-11-30 general_runoff null');
    });
  });

  it('runoffs have no filing tracks', async () => {
    await eachZone(() => {
      for (const runoff of [
        contest('2027-08-31', 'primary_runoff', 'republican'),
        contest('2027-11-30', 'general_runoff', null),
      ]) {
        expect(rules.filingTracks({ office: governor, contest: runoff })).toEqual([]);
      }
      expect(
        rules.filingTracks({
          office: congress,
          contest: contest('2026-04-07', 'primary_runoff', 'democratic'),
        }),
      ).toEqual([]);
    });
  });

  it('qualifying comes from the code', async () => {
    await eachZone(() => {
      const [track] = rules.filingTracks({
        office: governor,
        contest: contest('2023-08-08', 'primary', 'republican'),
      });
      expect(track?.track).toBe('party_primary');
      // The 2023 guide: "5:00 p.m., Wednesday, February 1, 2023".
      expect(track?.closesOn.value).toBe('2023-02-01');
      expect(track?.closesTime?.value).toBe('17:00');
      expect(track?.closesOn.citation.citation).toMatch(/^Miss\. Code Ann\. 23-15-299\(1\)\(a\)/);
      expect(track?.whereToFile?.value).toBe(
        "the secretary of the state executive committee of the candidate's party",
      );
      // "no such assessments may be paid before January 1 of the year".
      expect(track?.opensOn?.value).toBe('2023-01-01');
      expect(track?.signatures?.value).toEqual({ kind: 'none' });
      const [independent] = rules.filingTracks({
        office: governor,
        contest: contest('2023-11-07', 'general', null),
      });
      expect(independent?.whereToFile?.value).toBe('the Secretary of State');
    });
  });

  it('the 2027 qualifying deadline is February 1', async () => {
    await eachZone(() => {
      // 1 February 2027 is a Monday: no roll.
      const [track] = rules.filingTracks({
        office: senator,
        contest: contest('2027-08-03', 'primary', 'democratic'),
      });
      expect([track?.opensOn?.value, track?.closesOn.value]).toEqual(['2027-01-04', '2027-02-01']);
      expect(track?.closesOn.citation.quote).toContain(
        'FEBRUARY 1st Qualifying Deadline, 5:00 p.m.',
      );
      expect(track?.whereToFile?.citation.citation).toContain('Laws 2025, HB 811');
      // 1 February 2031 is a Saturday: the next business day is Monday 3 February.
      const [later] = rules.filingTracks({
        office: senator,
        contest: contest('2031-08-05', 'primary', 'democratic'),
      });
      expect(later?.closesOn.value).toBe('2031-02-03');
    });
  });

  it('uses the 2027 in-office opening for state, district and legislative candidates', () => {
    for (const ref of [governor, psc, senator, representative]) {
      const [independent] = rules.filingTracks({
        office: ref,
        contest: contest('2027-11-02', 'general', null),
      });
      const [party] = rules.filingTracks({
        office: ref,
        contest: contest('2027-08-03', 'primary', 'republican'),
      });
      for (const track of [party, independent]) {
        expect(track?.opensOn).toMatchObject({
          value: '2027-01-04',
          citation: {
            sourceUrl:
              'https://www.sos.ms.gov/content/documents/elections/2027%20Elections%20Calendar%20final.12.9.2026.pdf',
            validFrom: '2027-01-01',
            validTo: '2027-12-31',
          },
        });
        expect(track?.closesOn.value).toBe('2027-02-01');
        expect(track?.closesOn.citation.citation).toContain('23-15-299');
      }
      expect(independent?.petitionDue?.value).toBe('2027-02-01');
      expect(independent?.petitionDue?.citation.sourceUrl).toContain('HB0811SG.pdf');
      expect(independent?.whereToFile?.citation.sourceUrl).not.toContain('Elections%20Calendar');
      expect(party?.closesTime?.citation).toEqual(party?.closesOn.citation);
      const events = rules.contests({ office: ref, year: 2027 });
      expect(
        events
          .filter((c) => c.dateCitation.sourceUrl.includes('Elections%20Calendar'))
          .map((c) => c.kind),
      ).toEqual(['primary', 'primary', 'general']);
      expect(independent?.whereToFile?.value).toBe('the Secretary of State');
      expect(party?.whereToFile?.value).toContain('state executive committee');
      expect(party?.fee?.citation.sourceUrl ?? '').not.toContain('candidate-qualifying-forms');
      if (ref === senator || ref === representative) {
        expect(independent?.fee?.citation.quote).toContain('50 qualified electors of district');
        expect(independent?.fee?.citation.quote).toContain('$250 qualifying fee');
        expect(independent?.whereToFile?.citation.sourceUrl).toContain(
          'candidate-qualifying-forms',
        );
      } else {
        expect(independent?.fee?.citation.sourceUrl).not.toContain('candidate-qualifying-forms');
      }
    }
    for (const ref of [congress, { ...governor, state: 'OH' }]) {
      const [track] = rules.filingTracks({
        office: ref,
        contest: contest('2027-11-02', 'general', null),
      });
      expect(track?.opensOn?.value).not.toBe('2027-01-04');
    }
    const [other] = rules.filingTracks({
      office: governor,
      contest: contest('2027-11-09', 'general', null),
    });
    expect(other?.opensOn?.value).not.toBe('2027-01-04');
  });

  it('congressional qualifying rolls over Christmas', async () => {
    await eachZone(() => {
      // 23-15-299(3)(a) as amended: seventy-five days before 10 March 2026 is 25 December 2025.
      expect(msHolidays(2025).holidays.map((h) => h.date)).toContain('2025-12-25');
      const [track] = rules.filingTracks({
        office: congress,
        contest: contest('2026-03-10', 'primary', 'republican'),
      });
      expect([track?.opensOn?.value, track?.closesOn.value]).toEqual(['2025-12-01', '2025-12-26']);
      // 2024, before HB 811: sixty days before the 12 March presidential preference primary.
      const [earlier] = rules.filingTracks({
        office: congress,
        contest: contest('2024-03-12', 'primary', 'republican'),
      });
      expect(earlier?.closesOn.value).toBe('2024-01-12');
      // 2028: seventy-five days before 14 March 2028 is 30 December 2027, a Thursday.
      const [next] = rules.filingTracks({
        office: congress,
        contest: contest('2028-03-14', 'primary', 'republican'),
      });
      expect(next?.closesOn.value).toBe('2027-12-30');
    });
  });

  it('the legislature is elected together', async () => {
    await eachZone(() => {
      const years = (of: OfficeRef) =>
        [2023, 2024, 2025, 2026, 2027, 2028, 2029, 2030, 2031].filter(
          (y) => dates(of, y).length > 0,
        );
      expect(years(senator)).toEqual([2023, 2027, 2031]);
      expect(years(representative)).toEqual([2023, 2027, 2031]);
    });
  });

  it('federal primaries move to March', async () => {
    await eachZone(() => {
      // HB 293: the second Tuesday in March in every congressional year from 1 July 2025.
      expect(dates(congress, 2026)[0]).toBe('2026-03-10 primary republican');
      expect(dates(congress, 2030)[0]).toBe('2030-03-12 primary republican');
      expect(dates(congress, 2027)).toEqual([]);
      // 2 U.S.C. 7: no runoff after the federal general.
      expect(dates(congress, 2026).at(-1)).toBe('2026-11-03 general null');
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const fixture of MS_STATEWIDE_FIXTURES) {
        for (const fixtureCase of fixture.cases) {
          const tracks = rules.filingTracks({
            office: office(fixtureCase.office),
            contest: fixtureCase.contest,
          });
          const kinds = tracks.map((t) => t.track);
          expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
        }
      }
    });
  });

  it('fees and petitions follow the office', async () => {
    await eachZone(() => {
      const general = contest('2027-11-02', 'general', null);
      const [gov] = rules.filingTracks({ office: governor, contest: general });
      expect(gov?.fee?.value).toEqual({ kind: 'fixed', cents: 100_000 });
      expect(gov?.signatures?.value).toEqual({ kind: 'fixed', count: 1000 });
      const [commissioner] = rules.filingTracks({ office: psc, contest: general });
      expect(commissioner?.signatures?.value).toEqual({ kind: 'fixed', count: 300 });
      expect(commissioner?.fee?.value).toEqual({ kind: 'fixed', cents: 50_000 });
      const [member] = rules.filingTracks({ office: senator, contest: general });
      expect(member?.signatures?.value).toEqual({ kind: 'fixed', count: 50 });
      // A party's fee for the Governor is set by its executive committee within a range: not given.
      const [party] = rules.filingTracks({
        office: governor,
        contest: contest('2027-08-03', 'primary', 'republican'),
      });
      expect(party?.fee).toBeNull();
      const [memberParty] = rules.filingTracks({
        office: senator,
        contest: contest('2027-08-03', 'primary', 'republican'),
      });
      expect(memberParty?.fee?.value).toEqual({ kind: 'fixed', cents: 25_000 });
    });
  });

  it('the retirement system trustees have no contest and no filing', async () => {
    await eachZone(() => {
      const trustees = office({
        templateKey: 'pers-board-elected-trustees',
        officeTypeId: 'pension-board',
        schedule: MS_PENSION_BOARD,
        trackSet: MS_PENSION_BOARD_FILING,
        partisan: null,
      });
      expect(dates(trustees, 2027)).toEqual([]);
      expect(
        rules.filingTracks({ office: trustees, contest: contest('2027-11-02', 'general', null) }),
      ).toEqual([]);
    });
  });

  it('holidays carry citations', async () => {
    await eachZone(() => {
      const calendar = msHolidays(2027);
      for (const holiday of calendar.holidays) {
        expect(holiday.citation.citation).toBe('Miss. Code Ann. 3-3-7(1)');
        expect(holiday.citation.quote.length).toBeGreaterThan(0);
      }
      // 2027: 1 January Friday; 18 January; 15 February; 26 April; 31 May; 4 July a Sunday and the
      // 5th; 6 September; 11 November; 25 November; 25 December a Saturday, not moved.
      expect(calendar.holidays.map((h) => h.date)).toEqual([
        '2027-01-01',
        '2027-01-18',
        '2027-02-15',
        '2027-04-26',
        '2027-05-31',
        '2027-07-04',
        '2027-07-05',
        '2027-09-06',
        '2027-11-11',
        '2027-11-25',
        '2027-12-25',
      ]);
    });
  });

  it('ids carry the family prefix', () => {
    for (const id of [...msStatewidePart.schedules, ...msStatewidePart.trackSets]) {
      expect(id).toMatch(/^ms_[a-z0-9_]+$/);
      // No id of another family's prefix (D-950).
      expect(id).not.toMatch(/^ms_(county|muni|school|district|court|party)_/);
    }
  });

  it('run plans pass the shared check', () => {
    const tracks: (TrackKind | null)[] = ['party_primary', 'independent', null];
    for (const officeTypeId of MS_STATEWIDE_RUN_PLAN_TYPES) {
      for (const track of tracks) {
        const plan = rules.runPlan(officeTypeId, track, '2027-01-04');
        expect(plan, `${officeTypeId} ${String(track)}`).not.toBeNull();
        if (plan !== null) {
          expect(() => {
            assertRunPlanTemplate(plan, 'MS');
          }).not.toThrow();
        }
      }
    }
    expect(rules.runPlan('county-commission', 'party_primary', '2027-01-04')).toBeNull();
    expect(rules.runPlan('pension-board', null, '2027-01-04')).toBeNull();
    expect(rules.runPlan('governor', 'party_primary', '2022-12-31')).toBeNull();
  });

  it('run plan for a party-primary filer and for an independent filer', () => {
    const order = [
      ['check_eligibility', null],
      ['choose_ballot_line', null],
      ['collect_signatures', 'petition_due'],
      ['prepare_declaration', 'closes_on'],
      ['pay_filing_fee', 'closes_on'],
      ['file_paperwork', 'closes_on'],
      ['confirm_on_ballot', null],
    ];
    for (const track of ['party_primary', 'independent'] as const) {
      const plan = rules.runPlan('state-senate', track, '2027-01-04');
      expect(plan?.steps.map((s) => [s.id, s.anchor])).toEqual(order);
      if (plan !== null) {
        assertRunPlanTemplate(plan, 'MS');
      }
    }
  });

  it('no computed date in a fixture', () => {
    // The earlier 2026–27 fixture calendar has no qualifying dates for 2027.
    expect(JSON.stringify(MS_STATEWIDE_FIXTURES)).not.toMatch(/2027-0[12]-|2028-0[1-9]-/);
  });
});
