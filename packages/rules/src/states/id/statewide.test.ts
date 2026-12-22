// Idaho's statewide family part, run alone on the state's holidays (D-950). Every expected date is
// worked by hand from the cited sections and the published calendars, never read from the module.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { ID_STATEWIDE_FIXTURES } from '../../__fixtures__/id/statewide/index.ts';
import {
  ATTORNEY_GENERAL,
  GOVERNOR,
  LIEUTENANT_GOVERNOR,
  STATE_CONTROLLER,
  STATE_REPRESENTATIVE,
  STATE_SENATOR,
} from '../../__fixtures__/id/statewide/offices.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { idHolidays } from './holidays.ts';
import { ID_STATEWIDE_RUN_PLAN_TYPES, idPrimaryDay, idStatewidePart } from './statewide.ts';

const rules = partRulesForTest('ID', idStatewidePart, idHolidays);

/**
 * The primary is the third Tuesday in May (May 15 to 21). The declaration closes on the tenth
 * Friday before it (March 9 to 15) until Ch. 113, L. 2025 and on the twelfth Friday (February 23 to
 * March 1) since; an independent's declaration closes with it (34-708 (2)). The write-in
 * declaration closes on the eleventh Friday (March 2 to 8). The holidays of Idaho Code 73-108 in
 * February and March are Washington's Birthday alone, a Monday from February 15 to 21: no close
 * can fall on a holiday, so 73-110 never moves one.
 */
const WRITE_IN_STATUTE = {
  citation: 'Idaho Code § 34-702A(2)',
  sourceUrl: 'https://legislature.idaho.gov/statutesrules/idstat/Title34/T34CH7/SECT34-702A/',
  quote:
    '(2) The declaration of intent for write-in candidates for federal, state, or legislative district offices shall be filed with the secretary of state no later than 5:00 p.m. on the eleventh Friday before the primary election.',
  validFrom: '2025-07-01',
  validTo: null,
};

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'id.id_partisan.party_primary',
    trackSet: 'id_partisan',
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'Idaho Code 34-704: the tenth Friday before the third Tuesday in May (March 9 to 15) until Ch. 113, L. 2025, the twelfth Friday (February 23 to March 1) since; 73-108 names no holiday on those days.',
    },
  },
  {
    id: 'id.id_partisan.independent',
    trackSet: 'id_partisan',
    track: 'independent',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'Idaho Code 34-708(2): the declaration is filed during the 34-704 window, which closes on a Friday from March 9 to 15 (to 2024) or February 23 to March 1 (from 2026); no holiday of 73-108 falls there.',
    },
  },
  {
    id: 'id.id_partisan.write_in',
    trackSet: 'id_partisan',
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn'],
      reason:
        'Idaho Code 34-702A(2) since Ch. 113, L. 2025: the eleventh Friday before the third Tuesday in May, March 2 to 8, for the primary and the general alike; no holiday of 73-108 falls in March.',
    },
    years: {
      newRegime: true,
      since: '2025-07-01',
      statute: WRITE_IN_STATUTE,
      fields: ['closesOn'],
      reason:
        'Ch. 113, L. 2025 set the write-in deadline of 34-702A(2) from July 1, 2025; its first contests are the 2026 primary and general, fixtured from the 2026 calendar.',
    },
  },
];

const PARTISAN_TYPES = [
  'governor',
  'statewide-executive-other',
  'secretary-of-state',
  'state-treasurer',
  'attorney-general',
  'state-senate',
  'state-house',
];

describe('fixtures reproduce the published calendars', () => {
  runStateRulesSuite({
    state: 'ID',
    rules,
    fixtures: ID_STATEWIDE_FIXTURES,
    declaredRules,
    officialHosts: ['idaho.gov', 'voteidaho.gov', 'twinfallscounty.org'],
    // Every office of this family is nominated at a party primary (34-704 (2)) and may be won by an
    // independent candidate (34-708).
    partisanOfficeTypes: PARTISAN_TYPES,
    partyPrimaryExempt: false,
  });
});

function office(
  partial: Partial<OfficeRef> &
    Pick<OfficeRef, 'templateKey' | 'officeTypeId' | 'schedule' | 'trackSet'>,
): OfficeRef {
  return {
    state: 'ID',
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

const representative = office(STATE_REPRESENTATIVE);
const governor = office(GOVERNOR);

const primary = (date: string, party: string): ContestRef => ({ date, kind: 'primary', party });
const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });

function dates(of: OfficeRef, year: number): string[] {
  return rules.contests({ office: of, year }).map((c) => `${c.date} ${c.kind} ${String(c.party)}`);
}

function years(of: OfficeRef, from: number, to: number): number[] {
  const out: number[] = [];
  for (let year = from; year <= to; year++) {
    if (rules.contests({ office: of, year }).length > 0) {
      out.push(year);
    }
  }
  return out;
}

describe('ID statewide part', () => {
  it('the 2026 declaration window', async () => {
    await eachZone(() => {
      const tracks = rules.filingTracks({
        office: representative,
        contest: primary('2026-05-19', 'republican'),
      });
      const party = tracks.find((t) => t.track === 'party_primary');
      // The 2026 calendar: "FEB. 23 – 27 Candidate Filing Period ... no later than 5:00 p.m."
      expect(party?.opensOn?.value).toBe('2026-02-23');
      expect(party?.closesOn.value).toBe('2026-02-27');
      expect(party?.closesTime?.value).toBe('17:00');
      expect(party?.closesOn.citation.citation).toBe('Idaho Code § 34-704(2)');
      expect(party?.whereToFile?.value).toBe('the Secretary of State');
      expect(party?.fee?.value).toEqual({ kind: 'fixed', cents: 3000 });
      expect(party?.signatures?.value).toEqual({ kind: 'none' });
      expect(party?.withdrawalDeadline?.value).toBe('2026-03-06');
      const writeIn = tracks.find((t) => t.track === 'write_in');
      expect(writeIn?.closesOn.value).toBe('2026-03-06');
      expect(writeIn?.closesTime?.value).toBe('17:00');
      expect(writeIn?.fee?.value).toEqual({ kind: 'fixed', cents: 3000 });
      expect(writeIn?.signatures?.value).toEqual({ kind: 'none' });
      expect(writeIn?.alternatives[0]?.signatures.value).toEqual({ kind: 'fixed', count: 50 });
      expect(writeIn?.withdrawalDeadline?.value).toBe('2026-03-06');
    });
  });

  it('the 2024 window under the text before Ch. 113, L. 2025', async () => {
    await eachZone(() => {
      const tracks = rules.filingTracks({
        office: representative,
        contest: primary('2024-05-21', 'republican'),
      });
      // The twelfth Monday and the tenth Friday before May 21, 2024: March 4 and March 15.
      expect(tracks.map((t) => [t.track, t.opensOn?.value, t.closesOn.value])).toEqual([
        ['party_primary', '2024-03-04', '2024-03-15'],
      ]);
      const [track] = tracks;
      expect(track?.closesOn.citation.citation).toBe(
        'Idaho Code § 34-704(1) (before Ch. 113, L. 2025)',
      );
      expect(track?.withdrawalDeadline).toBeNull();
    });
  });

  it('the petition in lieu of the fee is an alternative', async () => {
    await eachZone(() => {
      const contest = primary('2026-05-19', 'democratic');
      const signaturesOf = (of: OfficeRef) =>
        rules
          .filingTracks({ office: of, contest })
          .find((t) => t.track === 'party_primary')
          ?.alternatives.map((a) => [a.kind, a.signatures.value, a.signatures.citation.citation]);
      // 34-626: 1,000 for a statewide office, 50 for a legislative district office.
      expect(signaturesOf(governor)).toEqual([
        ['petition_in_lieu_of_fee', { kind: 'fixed', count: 1000 }, 'Idaho Code § 34-626(a)'],
      ]);
      expect(signaturesOf(representative)).toEqual([
        ['petition_in_lieu_of_fee', { kind: 'fixed', count: 50 }, 'Idaho Code § 34-626(d)'],
      ]);
      // The fees of 34-607 (4), 34-608 (4) and 34-610 (4).
      const feeOf = (of: OfficeRef) =>
        rules.filingTracks({ office: of, contest }).find((t) => t.track === 'party_primary')?.fee
          ?.value;
      expect(feeOf(governor)).toEqual({ kind: 'fixed', cents: 30000 });
      expect(feeOf(office(LIEUTENANT_GOVERNOR))).toEqual({ kind: 'fixed', cents: 20000 });
      expect(feeOf(office(STATE_CONTROLLER))).toEqual({ kind: 'fixed', cents: 20000 });
    });
  });

  it('the independent declaration and its petition', async () => {
    await eachZone(() => {
      // 2030: the primary is May 21; the twelfth Friday before it is March 1 and the thirteenth
      // Monday February 25. The petition goes with the declaration (34-708 (2)): 50 signatures for
      // a legislative district office, 1,000 for a statewide office. The ninth Friday before the
      // general of November 5 is September 6 (34-717 (2)).
      expect(idPrimaryDay(2030)).toBe('2030-05-21');
      const tracks = rules.filingTracks({ office: representative, contest: general('2030-11-05') });
      const petition = tracks.find((t) => t.track === 'independent');
      expect([
        petition?.opensOn?.value,
        petition?.closesOn.value,
        petition?.closesTime?.value,
        petition?.petitionDue?.value,
        petition?.withdrawalDeadline?.value,
      ]).toEqual(['2030-02-25', '2030-03-01', '17:00', '2030-03-01', '2030-09-06']);
      expect(petition?.signatures?.value).toEqual({ kind: 'fixed', count: 50 });
      expect(petition?.signatures?.citation.citation).toBe('Idaho Code § 34-708(2)(c)');
      const [statewide] = rules.filingTracks({ office: governor, contest: general('2030-11-05') });
      expect(statewide?.signatures?.value).toEqual({ kind: 'fixed', count: 1000 });
      // The write-in declaration of the general closes before the primary: March 8, 2030.
      expect(tracks.find((t) => t.track === 'write_in')?.closesOn.value).toBe('2030-03-08');
      // No independent candidate at the primary (34-708 (1)).
      expect(
        rules
          .filingTracks({ office: representative, contest: primary('2030-05-21', 'republican') })
          .map((t) => t.track),
      ).toEqual(['party_primary', 'write_in']);
    });
  });

  it('elections follow the schedules', async () => {
    await eachZone(() => {
      // 34-601: the third Tuesday in May (May 19, 2026) and the general of November 3, with the four
      // registered parties' primaries.
      expect(dates(representative, 2026)).toEqual([
        '2026-05-19 primary constitution',
        '2026-05-19 primary democratic',
        '2026-05-19 primary libertarian',
        '2026-05-19 primary republican',
        '2026-11-03 general null',
      ]);
      expect(dates(representative, 2027)).toEqual([]);
      // No official page read names the 2024 primary's parties: the general alone.
      expect(dates(office(STATE_SENATOR), 2024)).toEqual(['2024-11-05 general null']);
      // The executive officers: 1974 and every four years (34-607 to 34-612).
      expect(years(governor, 2022, 2035)).toEqual([2022, 2026, 2030, 2034]);
      expect(years(office(ATTORNEY_GENERAL), 2026, 2031)).toEqual([2026, 2030]);
      expect(dates(office(STATE_CONTROLLER), 2030)[0]).toBe('2030-05-21 primary constitution');
      // The Legislature every even year (34-614 (1)).
      expect(years(office(STATE_SENATOR), 2022, 2028)).toEqual([2022, 2024, 2026, 2028]);
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      for (const fixtureCase of ID_STATEWIDE_FIXTURES.flatMap((f) => f.cases)) {
        const kinds = rules
          .filingTracks({ office: office(fixtureCase.office), contest: fixtureCase.contest })
          .map((t) => t.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    });
  });

  it('results have no fixed certification day', () => {
    // 34-1211: the board "shall meet within twenty-one (21) days after" each election.
    expect(rules.certificationDate({ office: governor, contest: general('2026-11-03') })).toBe(
      null,
    );
  });

  it('holidays carry citations', async () => {
    await eachZone(() => {
      const calendar = idHolidays(2026);
      for (const holiday of calendar.holidays) {
        expect(holiday.citation.citation).toBe('Idaho Code § 73-108');
        expect(holiday.citation.quote.length).toBeGreaterThan(0);
      }
      // July 4, 2026 is a Saturday: the preceding Friday (73-108).
      expect(calendar.holidays.map((h) => h.date)).toEqual([
        '2026-01-01',
        '2026-01-19',
        '2026-02-16',
        '2026-05-25',
        '2026-07-03',
        '2026-09-07',
        '2026-10-12',
        '2026-11-11',
        '2026-11-26',
        '2026-12-25',
      ]);
      // Christmas 2027 is a Saturday: Friday December 24; New Year's Day 2028 a Saturday: Friday
      // December 31, 2027. November 11, 2029 is a Sunday: Monday November 12.
      const odd = idHolidays(2027).holidays.map((h) => h.date);
      expect(odd).toContain('2027-12-24');
      expect(odd).toContain('2027-12-31');
      expect(idHolidays(2029).holidays.map((h) => h.date)).toContain('2029-11-12');
      expect(() => idHolidays(2017)).toThrow(RangeError);
    });
  });

  it('run plans for a party-primary filer and an independent filer', () => {
    const expected = [
      ['check_eligibility', 'always', null, []],
      ['choose_ballot_line', 'partisan', null, []],
      ['collect_signatures', 'signatures', 'petition_due', ['petition']],
      ['prepare_declaration', 'always', 'closes_on', ['declaration']],
      ['register_committee', 'always', null, ['finance_registration']],
      ['pay_filing_fee', 'fee', 'closes_on', []],
      ['file_paperwork', 'always', 'closes_on', []],
      ['confirm_on_ballot', 'always', null, []],
    ];
    for (const track of ['party_primary', 'independent'] as const) {
      const plan = rules.runPlan('state-house', track, '2026-02-01');
      expect(plan).not.toBeNull();
      if (plan !== null) {
        assertRunPlanTemplate(plan, 'ID');
        expect(plan.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual(expected);
        expect(plan.steps.find((s) => s.id === 'register_committee')?.note?.ruleCitation).toBe(
          'Idaho Code § 67-6603(a)',
        );
      }
    }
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
    for (const officeTypeId of ID_STATEWIDE_RUN_PLAN_TYPES) {
      for (const track of tracks) {
        const plan = rules.runPlan(officeTypeId, track, '2026-02-01');
        if (plan !== null) {
          checked += 1;
          expect(() => {
            assertRunPlanTemplate(plan, 'ID');
          }).not.toThrow();
        }
      }
    }
    // Seven office types, each with party_primary, independent, write_in and no track.
    expect(checked).toBe(7 * 4);
    expect(rules.runPlan('county-clerk', 'party_primary', '2026-02-01')).toBeNull();
    expect(rules.runPlan('governor', 'nonpartisan', '2026-02-01')).toBeNull();
    expect(rules.runPlan('governor', 'party_primary', '2021-12-31')).toBeNull();
  });

  it('ids carry the family prefix', () => {
    // That the fragment names each id, and names no other, is asserted where the fragment is read:
    // `pipeline/stages/pilots/id.statewide.test.ts` (this package reads no file).
    expect([...idStatewidePart.schedules, ...idStatewidePart.trackSets]).toEqual([
      'id_executive',
      'id_legislature',
      'id_federal',
      'id_partisan',
    ]);
    for (const id of [...idStatewidePart.schedules, ...idStatewidePart.trackSets]) {
      expect(id).toMatch(/^id_[a-z0-9_]+$/);
      expect(id).not.toMatch(/^id_(county|muni|school|district|court|party)_/);
    }
  });

  it('no computed 2028 date in a fixture', () => {
    // The state's first 2028 window in the wave dates is computed from statute (2028-02-21).
    const text = JSON.stringify(ID_STATEWIDE_FIXTURES);
    expect(text).not.toContain('2028-02-21');
    expect(text).not.toMatch(/2027-|2028-/);
  });
});
