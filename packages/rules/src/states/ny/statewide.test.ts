// New York's statewide family part, run alone on New York's public holidays: the published
// calendars of 2022, 2024 and 2026 through the shared fixture checker, and cases whose expected
// dates are worked by hand from Election Law §§ 1-106, 6-134, 6-136, 6-138, 6-142, 6-158, 6-164
// and 8-100 and General Construction Law § 24, never read from the module's output.
import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import { NY_STATEWIDE_FIXTURES } from '../../__fixtures__/ny/statewide/index.ts';
import { runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind, TrackOut } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import { nyHolidays } from './holidays.ts';
import {
  NY_PARTISAN,
  NY_PENSION_BOARD,
  NY_PENSION_BOARD_TRACKS,
  NY_PRIMARY_GENERAL,
  NY_RUN_PLAN_OFFICE_TYPES,
  nyPrimaryDay,
  nyStatewidePart,
} from './statewide.ts';

const rules = partRulesForTest('NY', nyStatewidePart, nyHolidays);

const PRIMARY_RANGE =
  'Election Law § 8-100(1)(a) puts the primary on the fourth Tuesday in June, June 22 to 28.';
const NO_HOLIDAY =
  "No day General Construction Law § 24 names falls in those ranges on that weekday: Dr. Martin Luther King, Jr. day, Washington's birthday and Memorial day are Mondays outside them (Memorial day is May 25 to 31, a Monday), Lincoln's birthday is February 12, Flag day is a Sunday in June and the general election day is in November.";

/** One declaration per (track set, track) the fixtures exercise (PIPE-rules-fixtures rule 4). */
const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ny.ny_partisan.party_primary',
    trackSet: NY_PARTISAN,
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn', 'petitionDue'],
      reason: `${PRIMARY_RANGE} § 6-158(1): the period opens on the thirteenth Monday before it (85 days: March 29 to April 4, a Monday) and closes on the twelfth Thursday (82 days: April 1 to 7, a Thursday); in 2026 § 6-158(1-a) closes it on the twelfth Monday (78 days: April 6). ${NO_HOLIDAY}`,
    },
  },
  {
    id: 'ny.ny_partisan.write_in',
    trackSet: NY_PARTISAN,
    track: 'write_in',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason: `${PRIMARY_RANGE} § 6-158(4): the opportunity-to-ballot petition is due on the eleventh Thursday before it (75 days: April 8 to 14, a Thursday). ${NO_HOLIDAY}`,
    },
  },
  {
    id: 'ny.ny_partisan.independent',
    trackSet: NY_PARTISAN,
    track: 'independent',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn', 'petitionDue'],
      reason: `Election Law § 8-100(1)(c) puts the general election on November 2 to 8, a Tuesday. § 6-158(9): the independent petition is filed from 24 weeks (May 18 to 24) to 23 weeks (May 25 to 31) before it, both Tuesdays. ${NO_HOLIDAY}`,
    },
  },
];

describe('fixtures reproduce the published calendars', () => {
  runStateRulesSuite({
    state: 'NY',
    rules,
    fixtures: NY_STATEWIDE_FIXTURES,
    declaredRules,
    // The Erie County Board of Elections' host and the Senate's statute host.
    officialHosts: ['elections.erie.gov', 'elections.ny.gov', 'www.nysenate.gov'],
    // Every office of the family is nominated at a party's primary or by independent petition.
    partisanOfficeTypes: [
      'governor',
      'statewide-executive-other',
      'attorney-general',
      'state-treasurer',
      'us-senate',
      'us-house',
      'state-senate',
      'state-house',
    ],
    partyPrimaryExempt: false,
  });
});

function office(officeTypeId: string, templateKey = officeTypeId): OfficeRef {
  return {
    state: 'NY',
    templateKey,
    officeTypeId,
    jurisdictionKind: 'state',
    countyGeoid: null,
    partisan: true,
    schedule: NY_PRIMARY_GENERAL,
    trackSet: NY_PARTISAN,
    staggerGroup: null,
    termYears: officeTypeId.startsWith('state-') && officeTypeId !== 'state-treasurer' ? 2 : 4,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
  };
}

const ASSEMBLY = office('state-house');
const SENATE = office('state-senate');
const GOVERNOR = office('governor');
const primary = (date: string, party = 'democratic'): ContestRef => ({
  date,
  kind: 'primary',
  party,
});
const general = (date: string): ContestRef => ({ date, kind: 'general', party: null });

function byKind(tracks: readonly TrackOut[], kind: TrackKind): TrackOut {
  const found = tracks.filter((t) => t.track === kind);
  expect(found, kind).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error(`no ${kind} track`);
  }
  return only;
}

const dates = (t: TrackOut) => ({
  petitionOpens: t.petitionOpens?.value ?? null,
  opensOn: t.opensOn?.value ?? null,
  closesOn: t.closesOn.value,
  petitionDue: t.petitionDue?.value ?? null,
  closesTime: t.closesTime?.value ?? null,
  withdrawalDeadline: t.withdrawalDeadline?.value ?? null,
});

describe('NY statewide part', () => {
  it('ids carry the family prefix', () => {
    for (const id of [...nyStatewidePart.schedules, ...nyStatewidePart.trackSets]) {
      expect(id).toMatch(/^ny_[a-z0-9_]+$/);
      // The other families' prefixes are not this family's.
      expect(id).not.toMatch(/^ny_(county|muni|school|district|court|party)_/);
    }
    expect(nyStatewidePart.schedules).toEqual(['ny_primary_general', 'ny_pension_board']);
    expect(nyStatewidePart.trackSets).toEqual(['ny_partisan', 'ny_pension_board']);
    expect(nyStatewidePart.family).toBe('statewide');
  });

  it('holidays carry citations', async () => {
    await eachZone(() => {
      const calendar = nyHolidays(2026);
      expect(calendar.state).toBe('NY');
      // 2026: Lincoln's birthday a Thursday; Flag day the second Sunday in June (the 14th), never
      // moved; Juneteenth a Friday; Independence day a Saturday, kept on the 4th (the Sunday rule
      // only); the general election day November 3.
      expect(calendar.holidays.map((h) => `${h.date} ${h.name}`)).toEqual([
        "2026-01-01 New Year's day",
        '2026-01-19 Dr. Martin Luther King, Jr. day',
        "2026-02-12 Lincoln's birthday",
        "2026-02-16 Washington's birthday",
        '2026-05-25 Memorial day',
        '2026-06-14 Flag day',
        '2026-06-19 Juneteenth',
        '2026-07-04 Independence day',
        '2026-09-07 Labor day',
        '2026-10-12 Columbus day',
        '2026-11-03 General election day',
        "2026-11-11 Veterans' day",
        '2026-11-26 Thanksgiving day',
        '2026-12-25 Christmas day',
      ]);
      // 2022: Christmas day and New Year's day of 2023 are Sundays, kept on the Monday after.
      const of2022 = nyHolidays(2022).holidays;
      expect(of2022.find((h) => h.name === 'Christmas day')?.date).toBe('2022-12-26');
      expect(of2022.find((h) => h.name === 'Christmas day')?.citation.quote).toContain(
        'except Flag day is Sunday',
      );
      expect(nyHolidays(2023).holidays.find((h) => h.name === "New Year's day")?.date).toBe(
        '2023-01-02',
      );
      for (const holiday of calendar.holidays) {
        expect(holiday.citation.citation).toBe('N.Y. General Construction Law § 24');
        expect(holiday.citation.sourceUrl).toBe('https://www.nysenate.gov/legislation/laws/GCN/24');
      }
      expect(() => nyHolidays(2019)).toThrow(RangeError);
      expect(nyHolidays(2020).holidays.map((h) => h.name)).not.toContain('Juneteenth');
      expect(nyHolidays(2021).holidays.map((h) => h.name)).toContain('Juneteenth');
      expect(() => nyHolidays(2101)).toThrow(RangeError);
    });
  });

  it('elections follow the schedule', async () => {
    await eachZone(() => {
      const of = (o: OfficeRef, year: number) =>
        rules
          .contests({ office: o, year })
          .map((c) => `${c.date} ${c.kind}${c.party === null ? '' : ` ${c.party}`}`);
      // The fourth Tuesday in June; the Tuesday next succeeding the first Monday in November.
      expect(of(GOVERNOR, 2026)).toEqual([
        '2026-06-23 primary democratic',
        '2026-06-23 primary republican',
        '2026-06-23 primary conservative',
        '2026-06-23 primary working_families',
        '2026-11-03 general',
      ]);
      expect(of(ASSEMBLY, 2024)[0]).toBe('2024-06-25 primary democratic');
      expect(of(ASSEMBLY, 2024)[4]).toBe('2024-11-05 general');
      expect(of(GOVERNOR, 2022)[0]).toBe('2022-06-28 primary democratic');
      // 2028: June's Tuesdays are 6, 13, 20 and 27; 2030: 4, 11, 18 and 25.
      expect(nyPrimaryDay(2028)).toBe('2028-06-27');
      expect(nyPrimaryDay(2030)).toBe('2030-06-25');
      // No contest of the family in an odd year.
      expect(of(ASSEMBLY, 2025)).toEqual([]);
      expect(of(ASSEMBLY, 2027)).toEqual([]);
      const contests = rules.contests({ office: GOVERNOR, year: 2026 });
      expect(contests.map((c) => c.dateCitation.citation)).toEqual([
        'N.Y. Election Law § 8-100(1)(a)',
        'N.Y. Election Law § 8-100(1)(a)',
        'N.Y. Election Law § 8-100(1)(a)',
        'N.Y. Election Law § 8-100(1)(a)',
        'N.Y. Election Law § 8-100(1)(c)',
      ]);
      expect(contests.every((c) => !c.electsOutright)).toBe(true);
      expect(() => rules.contests({ office: GOVERNOR, year: 2021 })).toThrow(RangeError);
      // The court-ordered 2022 congressional and State Senate primaries are not served.
      expect(() => rules.contests({ office: SENATE, year: 2022 })).toThrow(RangeError);
      expect(() => rules.contests({ office: office('us-house'), year: 2022 })).toThrow(RangeError);
      expect(of(SENATE, 2024)[0]).toBe('2024-06-25 primary democratic');
      // Another family's schedule is not this part's.
      expect(
        rules.contests({ office: { ...GOVERNOR, schedule: 'ny_county_x' }, year: 2026 }),
      ).toEqual([]);
    });
  });

  it('the 2026 designating petition dates', async () => {
    await eachZone(() => {
      // 23 June 2026: the thirteenth Monday before is 30 March; § 6-158(1-a) ends the 2026 period
      // on the twelfth Monday, 6 April; § 6-134(4-a) counts signatures from 41 days before it,
      // 24 February; § 6-158(2): declination by the fourth day after, 10 April.
      const party = byKind(
        rules.filingTracks({ office: ASSEMBLY, contest: primary('2026-06-23') }),
        'party_primary',
      );
      expect(dates(party)).toEqual({
        petitionOpens: '2026-02-24',
        opensOn: '2026-03-30',
        closesOn: '2026-04-06',
        petitionDue: '2026-04-06',
        closesTime: null,
        withdrawalDeadline: '2026-04-10',
      });
      expect(party.petitionDue?.value).toBe(party.closesOn.value);
      expect(party.closesOn.citation.citation).toBe('N.Y. Election Law § 6-158(1-a)');
      expect(party.petitionOpens?.citation.citation).toBe('N.Y. Election Law § 6-134(4-a)');
      // 2024: the twelfth Thursday before 25 June is 4 April, signatures from 37 days before it.
      const of2024 = byKind(
        rules.filingTracks({ office: ASSEMBLY, contest: primary('2024-06-25') }),
        'party_primary',
      );
      expect([of2024.petitionOpens?.value, of2024.opensOn?.value, of2024.closesOn.value]).toEqual([
        '2024-02-27',
        '2024-04-01',
        '2024-04-04',
      ]);
      expect(of2024.closesOn.citation.citation).toBe('N.Y. Election Law § 6-158(1)');
      // 2024, Member of Congress: L. 2024, ch. 93 opened the signing on Thursday, February 29
      // (the State Board's 2024 calendar); the filing window is the same.
      const congress2024 = byKind(
        rules.filingTracks({ office: office('us-house'), contest: primary('2024-06-25') }),
        'party_primary',
      );
      expect([
        congress2024.petitionOpens?.value,
        congress2024.opensOn?.value,
        congress2024.closesOn.value,
      ]).toEqual(['2024-02-29', '2024-04-01', '2024-04-04']);
      expect(congress2024.petitionOpens?.citation.citation).toBe(
        'L. 2024, ch. 93, as the State Board of Elections’ 2024 Political Calendar states it',
      );
      // Other years keep § 6-134(4) for Congress.
      const congress2028 = byKind(
        rules.filingTracks({ office: office('us-house'), contest: primary('2028-06-27') }),
        'party_primary',
      );
      expect(congress2028.petitionOpens?.citation.citation).toBe('N.Y. Election Law § 6-134(4)');
      // 2028: the primary is 27 June; the thirteenth Monday before is 3 April, the twelfth
      // Thursday 6 April (subdivision 1-a is repealed at the end of 2026).
      const of2028 = byKind(
        rules.filingTracks({ office: ASSEMBLY, contest: primary('2028-06-27') }),
        'party_primary',
      );
      expect([of2028.opensOn?.value, of2028.closesOn.value]).toEqual(['2028-04-03', '2028-04-06']);
    });
  });

  it('the opportunity-to-ballot petition', async () => {
    await eachZone(() => {
      // § 6-158(4): the eleventh Thursday before 23 June 2026 is 9 April; § 6-164: signatures from
      // sixteen days before the last day to file designating petitions (6 April): 21 March.
      const otb = byKind(
        rules.filingTracks({ office: ASSEMBLY, contest: primary('2026-06-23', 'republican') }),
        'write_in',
      );
      expect(dates(otb)).toEqual({
        petitionOpens: '2026-03-21',
        opensOn: null,
        closesOn: '2026-04-09',
        petitionDue: '2026-04-09',
        closesTime: null,
        withdrawalDeadline: null,
      });
      // The same number of signers as the designating petition.
      expect(otb.signatures?.value).toEqual({ kind: 'fixed', count: 500 });
      expect(otb.signatures?.citation.quote).toContain('equal in number to at least the number');
    });
  });

  it('independent petitions have their own window', async () => {
    await eachZone(() => {
      // § 6-158(9): 24 weeks before 3 November 2026 is 19 May, 23 weeks is 26 May; § 6-138(4):
      // signatures from six weeks before the last day, 14 April; § 6-158(11): the third day after
      // the twenty-third Tuesday, 29 May.
      const t2026 = byKind(
        rules.filingTracks({ office: ASSEMBLY, contest: general('2026-11-03') }),
        'independent',
      );
      expect(dates(t2026)).toEqual({
        petitionOpens: '2026-04-14',
        opensOn: '2026-05-19',
        closesOn: '2026-05-26',
        petitionDue: '2026-05-26',
        closesTime: null,
        withdrawalDeadline: '2026-05-29',
      });
      expect(t2026.signatures?.value).toEqual({ kind: 'fixed', count: 1500 });
      expect(t2026.whereToFile).toBeNull();
      // The Governor's petitions go to the State Board, by 5 p.m.
      const governor = byKind(
        rules.filingTracks({ office: GOVERNOR, contest: general('2026-11-03') }),
        'independent',
      );
      expect(governor.signatures?.value).toEqual({ kind: 'fixed', count: 45_000 });
      expect(governor.whereToFile?.value).toBe('New York State Board of Elections');
      expect(governor.closesTime?.value).toBe('17:00');
    });
  });

  it('signatures are the stated number', async () => {
    await eachZone(() => {
      const of = (o: OfficeRef) =>
        byKind(rules.filingTracks({ office: o, contest: primary('2026-06-23') }), 'party_primary')
          .signatures;
      const assembly = of(ASSEMBLY);
      const senate = of(SENATE);
      expect(assembly?.value).toEqual({ kind: 'fixed', count: 500 });
      expect(senate?.value).toEqual({ kind: 'fixed', count: 1000 });
      for (const cited of [assembly, senate]) {
        // The whole "need not exceed" sentence with the percentage, then the office's paragraph.
        expect(cited?.citation.quote).toContain(
          'All other petitions must be signed by not less than five per centum',
        );
        expect(cited?.citation.quote).toContain('need not exceed the following limits:');
      }
      expect(assembly?.citation.quote).toContain('five hundred signatures;');
      expect(senate?.citation.quote).toContain('one thousand signatures;');
      expect(of(GOVERNOR)?.value).toEqual({ kind: 'fixed', count: 15_000 });
      expect(of(GOVERNOR)?.citation.quote).toContain(
        'fifteen thousand or five per centum, whichever is less',
      );
      expect(of(office('us-house'))?.value).toEqual({ kind: 'fixed', count: 1250 });
      expect(of(office('us-senate'))?.value).toEqual({ kind: 'fixed', count: 15_000 });
    });
  });

  it('one track of each kind', async () => {
    await eachZone(() => {
      const types = ['governor', 'attorney-general', 'state-senate', 'state-house', 'us-house'];
      for (const type of types) {
        for (const year of [2024, 2026, 2028, 2030]) {
          for (const contest of rules.contests({ office: office(type), year })) {
            const kinds = rules.filingTracks({ office: office(type), contest }).map((t) => t.track);
            expect(kinds, `${type} ${contest.date}`).toEqual(
              contest.kind === 'primary' ? ['party_primary', 'write_in'] : ['independent'],
            );
          }
        }
      }
      expect(
        rules.filingTracks({
          office: { ...ASSEMBLY, trackSet: 'ny_county_x' },
          contest: general('2026-11-03'),
        }),
      ).toEqual([]);
    });
  });

  it('pension trustees have no contest', async () => {
    await eachZone(() => {
      const trustee: OfficeRef = {
        ...office('pension-board', 'nystrs-retired-member'),
        partisan: null,
        schedule: NY_PENSION_BOARD,
        trackSet: NY_PENSION_BOARD_TRACKS,
        termYears: 3,
      };
      for (const year of [2024, 2025, 2026, 2027]) {
        expect(rules.contests({ office: trustee, year })).toEqual([]);
      }
      expect(rules.filingTracks({ office: trustee, contest: general('2026-11-03') })).toEqual([]);
      expect(rules.runPlan('pension-board', null, '2026-03-01')).toBeNull();
    });
  });

  it('results have no computable certification day', () => {
    expect(
      rules.certificationDate({ office: ASSEMBLY, contest: general('2026-11-03') }),
    ).not.toBeNull();
  });

  it('run plans pass the shared check', () => {
    expect(nyStatewidePart.runPlanOfficeTypes).toEqual(NY_RUN_PLAN_OFFICE_TYPES);
    for (const type of NY_RUN_PLAN_OFFICE_TYPES) {
      for (const t of ['party_primary', 'independent'] as const) {
        const plan = rules.runPlan(type, t, '2026-03-01');
        if (type === 'us-house' || type === 'us-senate') {
          expect(plan).toBeNull();
          continue;
        }
        expect(plan, `${type} ${t}`).not.toBeNull();
        if (plan !== null) {
          expect(() => {
            assertRunPlanTemplate(plan, 'NY');
          }).not.toThrow();
        }
      }
      expect(rules.runPlan(type, 'write_in', '2026-03-01')).toBeNull();
      expect(rules.runPlan(type, 'party_primary', '2021-12-31')).toBeNull();
    }
    // An office type of another family gets the generic template from the API.
    expect(rules.runPlan('county-commission', 'party_primary', '2026-03-01')).toBeNull();
  });

  it('run plan for a designating-petition filer', () => {
    const plan = rules.runPlan('state-house', 'party_primary', '2026-03-01');
    expect(plan).not.toBeNull();
    if (plan === null) {
      return;
    }
    assertRunPlanTemplate(plan, 'NY');
    expect(plan.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
      ['check_eligibility', 'always', null, []],
      ['choose_ballot_line', 'partisan', null, []],
      ['collect_signatures', 'signatures', 'petition_due', ['petition']],
      ['prepare_declaration', 'always', 'closes_on', ['declaration']],
      ['register_committee', 'always', null, ['finance_registration']],
      ['pay_filing_fee', 'fee', 'closes_on', []],
      ['file_paperwork', 'always', 'closes_on', []],
      ['confirm_on_ballot', 'always', null, []],
    ]);
    expect(plan.steps.find((s) => s.id === 'register_committee')?.note?.ruleCitation).toBe(
      'N.Y. Election Law § 14-118(1)',
    );
    // A legislative candidate is designated by petition alone: no committee note.
    expect(plan.steps.find((s) => s.id === 'collect_signatures')?.note).toBeNull();
    // A statewide candidate may be designated by the state committee or by petition (§ 6-104).
    const governor = rules.runPlan('governor', 'party_primary', '2026-03-01');
    expect(governor).not.toBeNull();
    if (governor !== null) {
      assertRunPlanTemplate(governor, 'NY');
      const note = governor.steps.find((s) => s.id === 'collect_signatures')?.note;
      expect(note?.ruleCitation).toBe('N.Y. Election Law § 6-104');
      expect(note?.quote).toContain('shall be made by the state committee');
      expect(note?.quote).toContain('may make other designations by petition');
    }
  });

  it('no computed 2028 date in a fixture', () => {
    // D-380: data/wave-dates.yaml's computed 2028 opening (2028-01-27) and no date after 2026.
    for (const fixture of NY_STATEWIDE_FIXTURES) {
      const text = JSON.stringify(fixture);
      expect(text).not.toContain('2028-01-27');
      expect(text).not.toMatch(/20(2[789]|[3-9]\d)-\d\d-\d\d/);
      // The county board's calendars and the State Board's own.
      expect(new URL(fixture.source.url).hostname).toMatch(
        /^((www\.)?elections\.erie\.gov|elections\.ny\.gov)$/,
      );
    }
  });
});

describe('NY State Board of Elections, Where to File Petitions, legislative districts', () => {
  it.each([
    ['us-house', 'cd', 26, 13, 11, 2],
    ['state-senate', 'sldu', 63, 20, 26, 17],
    ['state-house', 'sldl', 150, 42, 65, 43],
  ] as const)(
    'covers every %s district for regular petitions',
    (type, layer, total, state, city, county) => {
      const counts = { state: 0, city: 0, county: 0 };
      for (let i = 1; i <= total; i++) {
        const districtKey = `tiger:${layer}:36${String(i).padStart(layer === 'cd' ? 2 : 3, '0')}`;
        const ref = { ...office(type), districtKey };
        const tracks = [
          primary('2026-06-23'),
          general('2026-11-03'),
          primary('2028-06-27', 'working_families'),
          general('2028-11-07'),
        ].flatMap((contest) => rules.filingTracks({ office: ref, contest }));
        expect(tracks).toHaveLength(6);
        const destination = tracks[0]?.whereToFile;
        expect(destination?.citation.sourceUrl).toBe(
          'https://legislation.nysenate.gov/pdf/laws/ELN6-144/',
        );
        expect(destination?.citation.citation).toContain(
          'https://elections.ny.gov/where-file-petitions',
        );
        expect(
          tracks.every((t) => t.whereToFile?.value === destination?.value && t.closesTime === null),
        ).toBe(true);
        if (destination?.value === 'New York State Board of Elections') counts.state++;
        else if (destination?.value === 'New York City Board of Elections') counts.city++;
        else {
          expect(destination?.value).toMatch(/ County Board of Elections$/);
          counts.county++;
        }
      }
      expect(counts).toEqual({ state, city, county });
    },
  );

  it.each([
    ['us-house', 'tiger:cd:3601', 'Suffolk County'],
    ['us-house', 'tiger:cd:3602', 'New York State'],
    ['us-house', 'tiger:cd:3604', 'Nassau County'],
    ['us-house', 'tiger:cd:3605', 'New York City'],
    ['state-senate', 'tiger:sldu:36035', 'Westchester County'],
    ['state-senate', 'tiger:sldu:36059', 'New York City'],
    ['state-house', 'tiger:sldl:36105', 'Dutchess County'],
    ['state-house', 'tiger:sldl:36149', 'Erie County'],
    ['state-house', 'tiger:sldl:36150', 'New York State'],
  ])('uses the published %s board for %s', (type, districtKey, board) => {
    const [track] = rules.filingTracks({
      office: { ...office(type), districtKey },
      contest: general('2026-11-03'),
    });
    expect(track?.whereToFile?.value).toBe(`${board} Board of Elections`);
    expect(track?.whereToFile?.citation.quote).toContain(
      board === 'New York State' ? 'two or more counties' : 'wholly within the city',
    );
  });

  it('does not extend the chart to other schedules, jurisdictions, maps or party contests', () => {
    const ref = { ...ASSEMBLY, districtKey: 'tiger:sldl:36001' };
    for (const change of [
      { districtKey: null },
      { districtKey: 'tiger:sldu:36001' },
      { districtKey: 'tiger:sldl:36151' },
      { districtKey: 'tiger:sldl:3601' },
      { districtKey: 'tiger:sldl:37001' },
      { templateKey: 'party-committee' },
      { partisan: false },
      { schedule: 'special' },
      { jurisdictionKind: 'county' as const },
    ]) {
      const [track] = rules.filingTracks({
        office: { ...ref, ...change },
        contest: general('2028-11-07'),
      });
      expect(track?.whereToFile).toBeNull();
    }
    for (const contest of [
      general('2024-11-05'),
      general('2030-11-05'),
      general('2028-11-06'),
      { ...general('2028-11-07'), party: 'democratic' },
      primary('2028-06-20'),
      primary('2028-06-27', 'other'),
    ]) {
      for (const track of rules.filingTracks({ office: ref, contest }))
        expect(track.whereToFile).toBeNull();
    }
  });
});

describe('NY signature requirements without enrollment or vote inputs', () => {
  it.each([
    ['state-house', 500, 1500],
    ['state-senate', 1000, 3000],
    ['us-house', 1250, 3500],
    ['us-senate', 15000, 45000],
  ] as const)(
    'shows the %s formulas without losing the petitioner distinction',
    (type, cap, independentCap) => {
      for (const kind of ['party_primary', 'independent', 'write_in'] as const) {
        const plan = rules.runPlan(type, kind, '2026-12-20');
        if (!plan) throw new Error('missing New York petition instructions');
        assertRunPlanTemplate(plan, 'NY');
        const independent = kind === 'independent';
        const formula = plan.steps.find((step) =>
          step.note?.sourceUrl.endsWith(independent ? '6-142' : '6-136'),
        );
        expect(formula?.when).not.toBe('signatures');
        expect(formula?.note?.ruleCitation).toContain(
          'ceiling is ' + String(independent ? independentCap : cap),
        );
        expect(formula?.note?.ruleCitation).toContain(independent ? 'gubernatorial vote' : 'party');
        expect(formula?.note?.ruleCitation).toContain('lower');
        if (type === 'us-senate')
          expect(formula?.note?.ruleCitation).toContain('half the congressional districts');
        if (kind === 'write_in')
          expect(plan.steps[0]?.note?.quote).toContain('who need not be specified');
        expect(plan.steps.some((s) => s.id === 'register_committee')).toBe(
          !type.startsWith('us-') && kind !== 'write_in',
        );
      }
    },
  );
  it('retains the statewide committee option only for the applicable state designation', () => {
    const plan = rules.runPlan('governor', 'party_primary', '2027-01-01');
    expect(
      plan?.steps.find((step) => step.id === 'prepare_declaration')?.note?.ruleCitation,
    ).toContain('6-104');
    expect(
      rules
        .runPlan('governor', 'independent', '2027-01-01')
        ?.steps.some((step) => step.note?.ruleCitation?.includes('6-104')),
    ).toBe(false);
    expect(rules.runPlan('governor', 'write_in', '2027-01-01')).toBeNull();
    expect(rules.runPlan('us-house', 'independent', '2026-12-19')).toBeNull();
  });
});
