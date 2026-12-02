import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { OH_FIXTURES } from '../__fixtures__/oh/index.ts';
import { runStateRulesSuite } from '../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../testing/check-fixtures.ts';
import type { Computed, OfficeRef, TrackOut } from '../types.ts';
import { ohRules } from './oh.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'oh.oh_partisan.party_primary',
    trackSet: 'oh_partisan',
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason:
        'R.C. 3513.05 makes the declaration due on the 90th day before a Tuesday primary, a Wednesday: 1 to 7 February before a May primary, 16 to 22 December before a March primary; no legal holiday of R.C. 1.14 falls on a Wednesday in those ranges',
    },
  },
  {
    id: 'oh.oh_partisan.independent',
    trackSet: 'oh_partisan',
    track: 'independent',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason:
        'R.C. 3513.257 makes the petition due the day before the primary, a Monday: 1 to 7 May or 15 to 21 March; no Monday holiday of R.C. 1.14 (third Monday of January or February, last of May, first of September, second of October) falls there',
    },
  },
  {
    id: 'oh.oh_partisan.write_in',
    trackSet: 'oh_partisan',
    track: 'write_in',
    rolled: {
      caseId: 'oh-2026-primary-write-in',
      field: 'closesOn',
      unrolled: '2026-02-22',
      direction: 'next_business_day',
    },
  },
  {
    id: 'oh.oh_nonpartisan.nonpartisan',
    trackSet: 'oh_nonpartisan',
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason:
        'R.C. 3513.251, 3513.253 and 3513.254 make petitions due on the 90th day before the November general, a Wednesday from 4 to 10 August, when no legal holiday of R.C. 1.14 falls',
    },
  },
  {
    id: 'oh.oh_nonpartisan.write_in',
    trackSet: 'oh_nonpartisan',
    track: 'write_in',
    rolled: {
      caseId: 'oh-2021-township-trustee',
      field: 'closesOn',
      unrolled: '2021-08-22',
      direction: 'next_business_day',
    },
  },
  {
    id: 'oh.oh_precinct_committee.party_primary',
    trackSet: 'oh_precinct_committee',
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason:
        'county central committee candidates file the declaration of R.C. 3513.05 on the 90th day before the primary, a Wednesday in 1 to 7 February or 16 to 22 December, when no legal holiday of R.C. 1.14 falls',
    },
  },
];

/**
 * The office types the Revised Code nominates at party primaries, each with a party-primary and an
 * independent case. Left out: the county central committee (party members only, R.C. 3517.03) and
 * the city council, partisan only where a charter keeps primaries.
 */
const partisanOfficeTypes = [
  'county-commission',
  'county-clerk',
  'county-treasurer',
  'district-attorney',
  'sheriff',
  'county-row-other',
  'governor',
  'secretary-of-state',
  'attorney-general',
  'statewide-executive-other',
  'state-treasurer',
  'us-senate',
  'us-house',
  'state-senate',
  'state-house',
];

runStateRulesSuite({
  state: 'OH',
  rules: ohRules,
  fixtures: OH_FIXTURES,
  declaredRules,
  officialHosts: ['vote.franklincountyohio.gov', 'codes.ohio.gov'],
  partisanOfficeTypes,
  partyPrimaryExempt: false,
});

function office(
  overrides: Partial<OfficeRef> & Pick<OfficeRef, 'schedule' | 'trackSet'>,
): OfficeRef {
  return {
    state: 'OH',
    templateKey: 'fixture-office',
    officeTypeId: 'county-commission',
    jurisdictionKind: 'county',
    countyGeoid: null,
    partisan: true,
    staggerGroup: null,
    termYears: null,
    payAnnualCents: null,
    population: null,
    ...overrides,
  };
}

const COMMISSIONER = office({
  templateKey: 'county-commissioner',
  schedule: 'oh_general',
  trackSet: 'oh_partisan',
});
const TOWNSHIP_TRUSTEE = office({
  templateKey: 'township-trustee',
  officeTypeId: 'township-board',
  jurisdictionKind: 'township',
  partisan: false,
  schedule: 'oh_township',
  trackSet: 'oh_nonpartisan',
});

function byTrack(tracks: readonly TrackOut[]): Record<string, TrackOut> {
  return Object.fromEntries(tracks.map((t) => [t.track, t]));
}

function cited(computed: Computed<unknown> | null): void {
  if (computed !== null) {
    expect(computed.citation.citation).not.toBe('');
    expect(computed.citation.quote).not.toBe('');
    expect(computed.citation.sourceUrl.startsWith('https://')).toBe(true);
  }
}

function allCited(track: TrackOut): void {
  for (const field of [
    track.opensOn,
    track.closesOn,
    track.closesTime,
    track.petitionOpens,
    track.petitionDue,
    track.fee,
    track.signatures,
    track.whereToFile,
    track.withdrawalDeadline,
  ]) {
    cited(field);
  }
}

describe('Ohio rules beyond the fixtures', () => {
  it('the 2026 primary windows', async () => {
    await eachZone(() => {
      // 2026-primary.fixtures.ts and 2026-general.fixtures.ts: filing deadline 4:00 p.m., February
      // 4, 2026; independent filing deadline 4:00 p.m., May 4, 2026.
      const primary = byTrack(
        ohRules.filingTracks({
          office: COMMISSIONER,
          contest: { date: '2026-05-05', kind: 'primary', party: 'republican' },
        }),
      );
      expect(primary['party_primary']?.closesOn.value).toBe('2026-02-04');
      expect(primary['party_primary']?.closesTime?.value).toBe('16:00');
      const general = byTrack(
        ohRules.filingTracks({
          office: COMMISSIONER,
          contest: { date: '2026-11-03', kind: 'general', party: null },
        }),
      );
      expect(general['independent']?.closesOn.value).toBe('2026-05-04');
      expect(general['independent']?.closesTime?.value).toBe('16:00');
    });
  });

  it('a township office files a nonpartisan petition', () => {
    const tracks = ohRules.filingTracks({
      office: TOWNSHIP_TRUSTEE,
      contest: { date: '2025-11-04', kind: 'general', party: null },
    });
    expect(tracks.map((t) => t.track)).toEqual(['nonpartisan', 'write_in']);
    // 2025-municipal-general.fixtures.ts: petitions by August 6, write-ins by August 25, 2025.
    expect(tracks.map((t) => t.closesOn.value)).toEqual(['2025-08-06', '2025-08-25']);
    expect(tracks[0]?.signatures?.value).toEqual({ kind: 'fixed', count: 25 });
    for (const track of tracks) {
      allCited(track);
    }
  });

  it('the presidential-year primary date', () => {
    const dates = (year: number) =>
      ohRules.contests({ office: COMMISSIONER, year }).map((c) => [c.date, c.kind, c.party]);
    expect(dates(2024)).toEqual([
      ['2024-03-19', 'primary', 'democratic'],
      ['2024-03-19', 'primary', 'republican'],
      ['2024-11-05', 'general', null],
    ]);
    expect(dates(2026)).toEqual([
      ['2026-05-05', 'primary', 'democratic'],
      ['2026-05-05', 'primary', 'republican'],
      ['2026-11-03', 'general', null],
    ]);
    expect(dates(2025)).toEqual([]);
  });

  it('a rule nobody could read is absent, not guessed', () => {
    // Every track set gives every contest kind of its schedule only cited tracks; the two whose
    // statute leaves the date to the district or the board give none.
    const cases: { office: OfficeRef; year: number }[] = [
      { office: COMMISSIONER, year: 2026 },
      { office: { ...COMMISSIONER, schedule: 'oh_judicial', trackSet: 'oh_judicial' }, year: 2026 },
      {
        office: office({
          officeTypeId: 'party-precinct-committee',
          jurisdictionKind: 'party',
          schedule: 'oh_primary',
          trackSet: 'oh_precinct_committee',
        }),
        year: 2026,
      },
      { office: TOWNSHIP_TRUSTEE, year: 2025 },
      {
        office: office({
          officeTypeId: 'school-board',
          jurisdictionKind: 'school_district',
          partisan: false,
          population: 30_000,
          schedule: 'oh_school',
          trackSet: 'oh_nonpartisan',
        }),
        year: 2025,
      },
      {
        office: office({
          officeTypeId: 'mayor',
          jurisdictionKind: 'city',
          partisan: null,
          schedule: 'oh_municipal_general',
          trackSet: 'oh_nonpartisan',
        }),
        year: 2025,
      },
    ];
    for (const { office: o, year } of cases) {
      const contests = ohRules.contests({ office: o, year });
      expect(contests.length, o.trackSet).toBeGreaterThan(0);
      for (const c of contests) {
        cited({ value: c.date, citation: c.dateCitation });
        const tracks = ohRules.filingTracks({ office: o, contest: c });
        expect(tracks.length, `${o.trackSet} ${c.kind}`).toBeGreaterThan(0);
        tracks.forEach(allCited);
      }
    }
    const swcd = office({
      officeTypeId: 'soil-water-conservation-board',
      jurisdictionKind: 'special_district',
      partisan: false,
      schedule: 'oh_swcd',
      trackSet: 'oh_swcd',
    });
    expect(ohRules.contests({ office: swcd, year: 2026 })).toEqual([]);
    expect(
      ohRules.filingTracks({
        office: swcd,
        contest: { date: '2026-11-03', kind: 'general', party: null },
      }),
    ).toEqual([]);
  });

  it('pension trustees have no contest', () => {
    const trustee = office({
      officeTypeId: 'pension-board',
      jurisdictionKind: 'state',
      partisan: false,
      schedule: 'oh_pension_board',
      trackSet: 'oh_pension_board',
    });
    for (const year of [2024, 2025, 2026, 2027]) {
      expect(ohRules.contests({ office: trustee, year })).toEqual([]);
    }
    expect(
      ohRules.filingTracks({
        office: trustee,
        contest: { date: '2026-11-03', kind: 'general', party: null },
      }),
    ).toEqual([]);
  });

  it('county pay by population class', () => {
    const auditor = (population: number) =>
      office({
        templateKey: 'county-auditor',
        officeTypeId: 'county-clerk',
        population,
        schedule: 'oh_general',
        trackSet: 'oh_partisan',
      });
    // R.C. 325.03, calendar year 2020: class 1 (1 - 55,000) $70,660; class 4 (200,001 - 400,000)
    // $104,666.
    const small = ohRules.countyPay({ office: auditor(40_000), year: 2020 });
    const large = ohRules.countyPay({ office: auditor(300_000), year: 2020 });
    expect(small?.value).toEqual({ amountCents: 7_066_000, period: 'year' });
    expect(large?.value).toEqual({ amountCents: 10_466_600, period: 'year' });
    expect(small?.citation.citation).toBe('R.C. 325.03');
    // The increases of R.C. 325.18 after 2020 are not computed: not known yet.
    expect(ohRules.countyPay({ office: auditor(40_000), year: 2026 })).toBeNull();
    expect(
      ohRules.countyPay({ office: { ...COMMISSIONER, population: 40_000 }, year: 2020 }),
    ).toBeNull();
  });

  const GENERIC_IDS = [
    'check_eligibility',
    'choose_ballot_line',
    'collect_signatures',
    'prepare_declaration',
    'pay_filing_fee',
    'file_paperwork',
    'confirm_on_ballot',
  ];
  // The declaration and its petition are filed together by the deadline (R.C. 3513.05), and the
  // module states that date as both petitionDue and closesOn, so each step keeps its generic anchor.
  const ANCHORS = [null, null, 'petition_due', 'closes_on', 'closes_on', 'closes_on', null];

  it('run plan for a party-primary filer', () => {
    const plan = ohRules.runPlan('county-commission', 'party_primary', '2026-02-04');
    expect(plan).not.toBeNull();
    if (plan === null) {
      return;
    }
    expect(() => {
      assertRunPlanTemplate(plan, 'OH');
    }).not.toThrow();
    expect(plan.steps.map((s) => s.id)).toEqual(GENERIC_IDS);
    expect(plan.steps.map((s) => s.anchor)).toEqual(ANCHORS);
  });

  it('run plan for an independent filer', () => {
    const plan = ohRules.runPlan('county-commission', 'independent', '2026-05-04');
    expect(plan).not.toBeNull();
    if (plan === null) {
      return;
    }
    expect(() => {
      assertRunPlanTemplate(plan, 'OH');
    }).not.toThrow();
    expect(plan.steps.map((s) => s.id)).toEqual(GENERIC_IDS);
    expect(plan.steps.map((s) => s.anchor)).toEqual(ANCHORS);
    const nonpartisan = ohRules.runPlan('township-board', 'nonpartisan', '2025-08-06');
    expect(nonpartisan).not.toBeNull();
    if (nonpartisan !== null) {
      assertRunPlanTemplate(nonpartisan, 'OH');
    }
    expect(ohRules.runPlan('county-commission', 'write_in', '2026-02-23')).toBeNull();
  });

  it('no computed date in a fixture', () => {
    const text = JSON.stringify(OH_FIXTURES);
    for (const computed of ['2027-02-03', '2027-08-04', '2027-12-22']) {
      expect(text).not.toContain(computed);
    }
  });
});
