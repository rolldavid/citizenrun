import { RunPlanTemplateSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { NY_COURTS_FIXTURES } from '../../__fixtures__/ny/courts/index.ts';
import { ERIE_COUNTY_COURT, SUPREME_COURT_EIGHTH } from '../../__fixtures__/ny/courts/offices.ts';
import { fixtureOffice, runStateRulesSuite } from '../../testing/check-fixtures.ts';
import type { RuleDeclaration } from '../../testing/check-fixtures.ts';
import { partRulesForTest } from '../../testing/part.ts';
import type { ContestRef, OfficeRef, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  FIRST_SERVED_DATE,
  NY_COURT_CONVENTION,
  NY_COURT_DESIGNATING,
  NY_COURT_GENERAL,
  NY_COURT_PRIMARY_GENERAL,
  nyCourtsPart,
  primaryDay,
} from './courts.ts';

/** The part alone, with the federal holidays (a family other than the statewide one gives none). */
const rules = partRulesForTest('NY', nyCourtsPart);

const NEVER_ROLLS_DESIGNATING =
  'Election Law § 6-158(1) fixes the window on the thirteenth Monday and the twelfth Thursday (in 2026 the twelfth Monday) before the primary, the fourth Tuesday in June (§ 8-100): 29 March to 4 April and 30 March to 7 April, where no holiday falls on a Monday or a Thursday';
const NEVER_ROLLS_INDEPENDENT =
  'Election Law § 6-158(9) fixes the window on the Tuesdays twenty-four and twenty-three weeks before the general election, the Tuesday after the first Monday in November (§ 8-100): 17 to 31 May, where no holiday falls on a Tuesday';

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'ny.ny_court_designating.party_primary',
    trackSet: NY_COURT_DESIGNATING,
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn', 'petitionDue'],
      reason: NEVER_ROLLS_DESIGNATING,
    },
  },
  {
    id: 'ny.ny_court_designating.independent',
    trackSet: NY_COURT_DESIGNATING,
    track: 'independent',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn', 'petitionDue'],
      reason: NEVER_ROLLS_INDEPENDENT,
    },
  },
  {
    id: 'ny.ny_court_convention.independent',
    trackSet: NY_COURT_CONVENTION,
    track: 'independent',
    rolled: {
      never: true,
      fields: ['opensOn', 'closesOn', 'petitionDue'],
      reason: NEVER_ROLLS_INDEPENDENT,
    },
  },
];

describe('the courts part', () => {
  runStateRulesSuite({
    state: 'NY',
    rules,
    fixtures: NY_COURTS_FIXTURES,
    declaredRules,
    officialHosts: ['elections.erie.gov', 'elections.ny.gov', 'legislation.nysenate.gov'],
    // Every judge of the part is a party's nominee or an independent body's (Election Law §§ 6-106,
    // 6-110, 6-138); the county judges' party-primary filers stand for the type.
    partisanOfficeTypes: ['trial-judge'],
    partyPrimaryExempt: false,
  });
});

function office(fixture: typeof ERIE_COUNTY_COURT, overrides: Partial<OfficeRef> = {}): OfficeRef {
  return { ...fixtureOffice('NY', fixture, fixture.templateKey), ...overrides };
}

const supreme = office(SUPREME_COURT_EIGHTH);
const erie = office(ERIE_COUNTY_COURT);
const firstDistrict = office(SUPREME_COURT_EIGHTH, { templateKey: 'supreme-court-jd-1' });
const newYorkSurrogate = office(ERIE_COUNTY_COURT, {
  templateKey: 'surrogate-new-york-county',
  jurisdictionKind: 'city',
  countyGeoid: '36061',
  population: null,
  termYears: 14,
});
const westchester = office(ERIE_COUNTY_COURT, {
  templateKey: 'county-court-eight',
  countyGeoid: '36119',
  population: 1_000_000,
});
const hamilton = office(ERIE_COUNTY_COURT, {
  templateKey: 'county-court-one-1',
  countyGeoid: '36041',
  population: 5000,
});
const townJustice = office(ERIE_COUNTY_COURT, {
  templateKey: 'town-justice',
  jurisdictionKind: 'township',
  population: 120_000,
  termYears: 4,
});

function tracks(o: OfficeRef, contest: ContestRef) {
  return rules.filingTracks({ office: o, contest });
}

const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
const PRIMARY_2026: ContestRef = { date: '2026-06-23', kind: 'primary', party: 'democratic' };
const PRIMARY_2027: ContestRef = { date: '2027-06-22', kind: 'primary', party: 'republican' };

describe('New York courts part', () => {
  it('fixtures reproduce the published calendars', () => {
    expect(NY_COURTS_FIXTURES.map((f) => [f.source.url.split('/').pop(), f.source.sha256])).toEqual(
      [
        [
          '2023%20Political%20Calendar.pdf',
          '0ef95895c27b976a3b5b6617d315e471dc4723ed24ccb9cb3b72eed48c8abb10',
        ],
        [
          '2024%20Political%20Calendar.pdf',
          'df82bd812664d2e4e2c97e917b871c2fa2dab61def6fea079265fb20c2ed7f31',
        ],
        [
          '2024-political-calendar-quad-fold-final-draftv3.pdf',
          'db69051a1fc6047b3504bb2cfbb6643e1a77fb5aec2179fee6c0d72e23de7710',
        ],
        [
          '2025%20Political%20Calendarnew.pdf',
          'bd32ab6cec07d6252ab46c46a89d950121d252898cd71eccac4a624288add59a',
        ],
        [
          '2026%20Political%20Calendar.pdf',
          'c228b43cfaf7eace877c335f2721c0f2aaaf0137544d2e8db4376e1d89c1de65',
        ],
        [
          '2026-political-calendar-quad-fold-12.9.2025-final.pdf',
          'e17054fbcce79eecf8e3515d5d6ca9daea07843e79ca8f8a8c41b646c26bc582',
        ],
      ],
    );
    // The Erie County board's calendars and the State Board's own.
    for (const fixture of NY_COURTS_FIXTURES) {
      expect(['elections.erie.gov', 'elections.ny.gov']).toContain(
        new URL(fixture.source.url).hostname,
      );
    }
  });

  it('ids carry the family prefix', () => {
    expect(nyCourtsPart.family).toBe('courts');
    expect(nyCourtsPart.schedules).toEqual([NY_COURT_GENERAL, NY_COURT_PRIMARY_GENERAL]);
    expect(nyCourtsPart.trackSets).toEqual([NY_COURT_DESIGNATING, NY_COURT_CONVENTION]);
    // Each id is named by an entry of data/templates/ny/courts.yaml: the pipeline's family test
    // (stages/pilots/ny.courts.test.ts) checks that, since this package reads no template.
    for (const id of [...nyCourtsPart.schedules, ...nyCourtsPart.trackSets]) {
      expect(id.startsWith('ny_court_')).toBe(true);
      expect(
        NY_COURTS_FIXTURES.some((f) =>
          [...f.contests, ...f.cases].some(
            (c) => c.office.schedule === id || c.office.trackSet === id,
          ),
        ),
        id,
      ).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of NY_COURTS_FIXTURES) {
      for (const item of fixture.contests) {
        const ref = fixtureOffice('NY', item.office, item.id);
        for (const out of rules.contests({ office: ref, year: item.year })) {
          const kinds = tracks(ref, out).map((t) => t.track);
          expect(new Set(kinds).size).toBe(kinds.length);
        }
      }
      for (const item of fixture.cases) {
        const ref = fixtureOffice('NY', item.office, item.id);
        const kinds = tracks(ref, item.contest).map((t) => t.track);
        expect(new Set(kinds).size).toBe(kinds.length);
      }
    }
  });

  it('run plans pass the shared check', () => {
    expect(nyCourtsPart.runPlanOfficeTypes).toEqual(['trial-judge']);
    const kinds: (TrackKind | null)[] = [
      'party_primary',
      'independent',
      'nonpartisan',
      'write_in',
      'incumbent',
      null,
    ];
    let checked = 0;
    for (const officeTypeId of nyCourtsPart.runPlanOfficeTypes) {
      for (const track of kinds) {
        const plan = rules.runPlan(officeTypeId, track, '2026-01-15');
        if (plan !== null) {
          checked += 1;
          expect(() => {
            assertRunPlanTemplate(plan, 'NY');
          }).not.toThrow();
        }
      }
    }
    expect(checked).toBe(3);
    expect(rules.runPlan('trial-judge', 'party_primary', '2022-12-31')).toBeNull();
    expect(rules.runPlan('state-appellate-judge', 'party_primary', '2026-01-15')).toBeNull();
  });

  it('run plan for a convention nominee', () => {
    const plan = rules.runPlan('trial-judge', null, '2026-01-15');
    if (plan === null) {
      throw new Error('no convention template');
    }
    assertRunPlanTemplate(plan, 'NY');
    expect(RunPlanTemplateSchema.safeParse(plan).success).toBe(true);
    expect(plan.steps.map((s) => s.id)).toEqual([
      'check_eligibility',
      'choose_ballot_line',
      'collect_signatures',
      'prepare_declaration',
      'pay_filing_fee',
      'file_paperwork',
      'confirm_on_ballot',
    ]);
    const ballot = plan.steps.find((s) => s.id === 'choose_ballot_line');
    // The convention nominates; the candidate files no paper for the party's nomination.
    expect(ballot?.note).toEqual({
      quote:
        'Party nominations for the office of justice of the supreme court shall be made by the judicial district convention.',
      sourceUrl: 'https://legislation.nysenate.gov/pdf/laws/ELN6-106',
      ruleCitation: 'N.Y. Election Law § 6-106',
    });
    expect(plan.steps.filter((s) => s.note !== null).map((s) => s.id)).toEqual([
      'check_eligibility',
      'choose_ballot_line',
    ]);
    // The Supreme Court's general contest has no party-primary track, and its primary none at all.
    expect(tracks(supreme, GENERAL_2026).map((t) => t.track)).toEqual(['independent']);
    expect(tracks(supreme, PRIMARY_2026)).toEqual([]);
    // The type's party-primary template is the county judges' designating petition (the default
    // for a type with convention and primary offices both).
    const designating = rules.runPlan('trial-judge', 'party_primary', '2026-01-15');
    if (designating === null) {
      throw new Error('no designating template');
    }
    assertRunPlanTemplate(designating, 'NY');
    expect(designating.steps.find((s) => s.id === 'choose_ballot_line')?.note?.ruleCitation).toBe(
      'N.Y. Election Law § 6-110',
    );
  });

  it('run plan for a designating-petition filer', () => {
    const plan = rules.runPlan('trial-judge', 'party_primary', '2026-01-15');
    if (plan === null) {
      throw new Error('no designating template');
    }
    assertRunPlanTemplate(plan, 'NY');
    expect(plan.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
      ['check_eligibility', 'always', null, []],
      ['choose_ballot_line', 'partisan', null, []],
      ['collect_signatures', 'signatures', 'petition_due', ['petition']],
      ['prepare_declaration', 'always', 'closes_on', ['declaration']],
      ['pay_filing_fee', 'fee', 'closes_on', []],
      ['file_paperwork', 'always', 'closes_on', []],
      ['confirm_on_ballot', 'always', null, []],
    ]);
    expect(plan.steps.map((s) => s.note?.ruleCitation ?? null)).toEqual([
      'N.Y. Const. art. VI, § 20(a)',
      'N.Y. Election Law § 6-110',
      'N.Y. Election Law § 6-134(4)',
      null,
      null,
      'N.Y. Election Law § 6-144',
      null,
    ]);
    const independent = rules.runPlan('trial-judge', 'independent', '2026-01-15');
    if (independent === null) {
      throw new Error('no independent template');
    }
    assertRunPlanTemplate(independent, 'NY');
    expect(independent.steps.map((s) => s.note?.ruleCitation ?? null)).toEqual([
      'N.Y. Const. art. VI, § 20(a)',
      'N.Y. Election Law § 6-138(1)',
      'N.Y. Election Law § 6-138(4)',
      null,
      null,
      'N.Y. Election Law § 6-144',
      null,
    ]);
  });

  it('the 2026 designating petition dates', () => {
    // Election Law § 6-158(1-a) and § 6-134(4-a), for 2026 only: the twelfth Monday, and signatures
    // from 41 days before it.
    const [petition] = tracks(erie, PRIMARY_2026);
    expect(petition?.track).toBe('party_primary');
    expect([
      petition?.petitionOpens?.value,
      petition?.opensOn?.value,
      petition?.closesOn.value,
      petition?.petitionDue?.value,
      petition?.withdrawalDeadline?.value,
    ]).toEqual(['2026-02-24', '2026-03-30', '2026-04-06', '2026-04-06', '2026-04-10']);
    expect(petition?.closesOn.citation.citation).toBe('N.Y. Election Law § 6-158(1-a)');
    expect(petition?.petitionDue?.citation).toEqual(petition?.closesOn.citation);
    expect(petition?.petitionOpens?.citation.citation).toBe('N.Y. Election Law § 6-134(4-a)');
    // 2027 returns to the twelfth Thursday and 37 days.
    const [next] = tracks(erie, PRIMARY_2027);
    expect([next?.petitionOpens?.value, next?.opensOn?.value, next?.closesOn.value]).toEqual([
      '2027-02-23',
      '2027-03-29',
      '2027-04-01',
    ]);
    expect(next?.closesOn.citation.citation).toBe('N.Y. Election Law § 6-158(1)');
  });

  it('independent petitions have their own window', () => {
    const [independent] = tracks(erie, GENERAL_2026);
    expect([
      independent?.track,
      independent?.petitionOpens?.value,
      independent?.opensOn?.value,
      independent?.closesOn.value,
      independent?.petitionDue?.value,
      independent?.withdrawalDeadline?.value,
    ]).toEqual([
      'independent',
      '2026-04-14',
      '2026-05-19',
      '2026-05-26',
      '2026-05-26',
      '2026-05-29',
    ]);
  });

  it('signatures are the stated number', () => {
    const signatures = (o: OfficeRef, contest: ContestRef) => tracks(o, contest)[0]?.signatures;
    // § 6-136(2): the lesser of five per cent and the stated number, by the county's population.
    expect(signatures(erie, PRIMARY_2026)?.value).toEqual({ kind: 'fixed', count: 2000 });
    expect(signatures(erie, PRIMARY_2026)?.citation.quote).toContain(
      'not less than five per centum',
    );
    expect(signatures(hamilton, PRIMARY_2026)?.value).toEqual({ kind: 'fixed', count: 500 });
    expect(
      signatures(office(ERIE_COUNTY_COURT, { population: 100_000 }), PRIMARY_2026)?.value,
    ).toEqual({
      kind: 'fixed',
      count: 1000,
    });
    expect(signatures(newYorkSurrogate, PRIMARY_2026)?.value).toEqual({
      kind: 'fixed',
      count: 4000,
    });
    // A town office's cap is its county's, which the office does not carry.
    expect(signatures(townJustice, PRIMARY_2026)).toBeNull();
    expect(signatures(office(ERIE_COUNTY_COURT, { population: null }), PRIMARY_2026)).toBeNull();
    // § 6-142(2): independent petitions.
    expect(signatures(erie, GENERAL_2026)?.value).toEqual({ kind: 'fixed', count: 1500 });
    expect(signatures(townJustice, GENERAL_2026)?.value).toEqual({ kind: 'fixed', count: 1500 });
    expect(signatures(supreme, GENERAL_2026)?.value).toEqual({ kind: 'fixed', count: 3500 });
    expect(signatures(firstDistrict, GENERAL_2026)?.value).toEqual({ kind: 'fixed', count: 4000 });
    expect(signatures(newYorkSurrogate, GENERAL_2026)?.value).toEqual({
      kind: 'fixed',
      count: 4000,
    });
    expect(signatures(supreme, GENERAL_2026)?.citation.quote).toContain(
      'not more than three thousand five hundred signatures',
    );
  });

  it('where and until when papers are filed', () => {
    const place = (o: OfficeRef, contest: ContestRef) => {
      const [t] = tracks(o, contest);
      return [t?.whereToFile?.value, t?.closesTime?.value ?? null];
    };
    expect(place(erie, PRIMARY_2026)).toEqual(['the board of elections of the county', '17:00']);
    expect(place(westchester, PRIMARY_2026)).toEqual([
      'the board of elections of the county',
      null,
    ]);
    expect(place(supreme, GENERAL_2026)).toEqual([
      'the New York State Board of Elections',
      '17:00',
    ]);
    expect(place(firstDistrict, GENERAL_2026)).toEqual([
      'the Board of Elections in the City of New York',
      null,
    ]);
    expect(place(newYorkSurrogate, PRIMARY_2026)).toEqual([
      'the Board of Elections in the City of New York',
      null,
    ]);
    // Petition-only filing; New York Election Law charges no filing fee.
    expect(tracks(erie, PRIMARY_2026)[0]?.fee?.value).toEqual({ kind: 'none' });
  });

  it('Supreme Court has no primary track', () => {
    expect(rules.contests({ office: supreme, year: 2026 }).map((c) => [c.date, c.kind])).toEqual([
      ['2026-11-03', 'general'],
    ]);
    expect(tracks(supreme, GENERAL_2026).map((t) => t.track)).toEqual(['independent']);
    expect(tracks(supreme, { ...PRIMARY_2026 })).toEqual([]);
  });

  it('the other judges have a primary per party and the general', () => {
    expect(primaryDay(2027)).toBe('2027-06-22');
    expect(
      rules.contests({ office: erie, year: 2027 }).map((c) => [c.date, c.kind, c.party]),
    ).toEqual([
      ['2027-06-22', 'primary', 'democratic'],
      ['2027-06-22', 'primary', 'republican'],
      ['2027-06-22', 'primary', 'conservative'],
      ['2027-06-22', 'primary', 'working_families'],
      ['2027-11-02', 'general', null],
    ]);
    expect(rules.contests({ office: townJustice, year: 2027 })).toHaveLength(5);
  });

  it('a year outside the served years, an unknown id or a contest before the text read', () => {
    expect(() => rules.contests({ office: erie, year: 2022 })).toThrow(RangeError);
    expect(() => rules.contests({ office: erie, year: 2101 })).toThrow(RangeError);
    expect(() =>
      nyCourtsPart.contests(
        { office: { ...erie, schedule: 'ny_court_other' }, year: 2026 },
        () => ({
          state: 'NY',
          year: 2026,
          holidays: [],
        }),
      ),
    ).toThrow(RangeError);
    expect(() =>
      nyCourtsPart.filingTracks(
        { office: { ...erie, trackSet: 'ny_court_other' }, contest: PRIMARY_2026 },
        () => ({ state: 'NY', year: 2026, holidays: [] }),
      ),
    ).toThrow(RangeError);
    expect(tracks(erie, { date: '2022-06-28', kind: 'primary', party: 'democratic' })).toEqual([]);
    expect(tracks(erie, { date: '2026-11-03', kind: 'retention', party: null })).toEqual([]);
    expect(FIRST_SERVED_DATE).toBe('2023-01-01');
    const cert = rules.certificationDate({ office: erie, contest: GENERAL_2026 });
    expect(cert?.value).toBe('2026-11-28');
    expect(cert?.citation.citation).toBe('N.Y. Elec. Law § 9-214');
    expect(rules.certificationDate({ office: erie, contest: PRIMARY_2026 })).toBeNull();
  });

  it('no computed date in a fixture', () => {
    // data/wave-dates.yaml gives New York's first 2028 window as 2028-01-27 with basis
    // computed_from_statute: it never appears in a fixture (D-380), and no 2028 date does.
    expect(NY_COURTS_FIXTURES).toHaveLength(6);
    for (const fixture of NY_COURTS_FIXTURES) {
      const text = JSON.stringify(fixture);
      expect(text).not.toContain('2028-01-27');
      expect(text).not.toMatch(/"2028-\d\d-\d\d"/);
    }
  });
});

// The statute pass: the elected city court judges outside New York City (Uniform City Court Act
// § 2104) are entries of the city type. Their papers go to the county's board (§ 6-144), their
// designating signers follow the city's population (§ 6-136(2)(d) to (f), "cities or counties")
// and their independent signers are § 6-142(2)(a)'s, "any county or portion thereof outside the
// city of New York". The populations below are test inputs, not any city's count.
describe('New York courts part, statute pass', () => {
  const cityCourt = (templateKey: string, countyGeoid: string, population: number | null) =>
    office(ERIE_COUNTY_COURT, {
      templateKey,
      jurisdictionKind: 'city',
      countyGeoid,
      population,
      termYears: 10,
    });
  const large = cityCourt('city-court-buffalo', '36029', 300_000);
  const middle = cityCourt('city-court-ithaca', '36109', 30_000);
  const small = cityCourt('city-court-part-time-glens-falls', '36113', 10_000);
  const westchesterCity = cityCourt('city-court-yonkers', '36119', 200_000);
  const unknownPopulation = cityCourt('city-court-rome', '36065', null);

  function first(o: OfficeRef, contest: ContestRef) {
    const [track, ...more] = tracks(o, contest);
    expect(more).toEqual([]);
    return track;
  }

  it('a city court outside New York City files at its county board', () => {
    for (const o of [large, middle, small]) {
      for (const contest of [PRIMARY_2026, GENERAL_2026]) {
        const track = first(o, contest);
        expect([track?.whereToFile?.value, track?.closesTime?.value], o.templateKey).toEqual([
          'the board of elections of the county',
          '17:00',
        ]);
        expect(track?.whereToFile?.citation.quote).toContain('Board of Elections of the county');
      }
    }
    // Westchester's board takes papers until midnight on the last day (§ 1-106(1)).
    expect(first(westchesterCity, PRIMARY_2026)?.closesTime).toBeNull();
    // New York City's surrogates still file at the city's board.
    expect(first(newYorkSurrogate, PRIMARY_2026)?.whereToFile?.value).toBe(
      'the Board of Elections in the City of New York',
    );
  });

  it('city court signatures follow the city population', () => {
    const designating = (o: OfficeRef) => first(o, PRIMARY_2026)?.signatures;
    expect(designating(large)?.value).toEqual({ kind: 'fixed', count: 2000 });
    expect(designating(large)?.citation.quote).toContain('cities or counties, except the city');
    expect(designating(middle)?.value).toEqual({ kind: 'fixed', count: 1000 });
    expect(designating(small)?.value).toEqual({ kind: 'fixed', count: 500 });
    expect(designating(small)?.citation.quote).toContain('any other city or county');
    expect(designating(unknownPopulation)).toBeNull();
    for (const o of [large, middle, small, westchesterCity]) {
      const independent = first(o, GENERAL_2026)?.signatures;
      expect(independent?.value, o.templateKey).toEqual({ kind: 'fixed', count: 1500 });
      expect(independent?.citation.quote).toContain('any county or portion thereof outside');
    }
    expect(designating(newYorkSurrogate)?.value).toEqual({ kind: 'fixed', count: 4000 });
  });

  it('a city court has a primary per party and the general', () => {
    expect(rules.contests({ office: middle, year: 2027 }).map((c) => [c.kind, c.party])).toEqual([
      ['primary', 'democratic'],
      ['primary', 'republican'],
      ['primary', 'conservative'],
      ['primary', 'working_families'],
      ['general', null],
    ]);
    expect(tracks(middle, PRIMARY_2027).map((t) => t.track)).toEqual(['party_primary']);
    expect(tracks(middle, { date: '2027-11-02', kind: 'retention', party: null })).toEqual([]);
  });
});
