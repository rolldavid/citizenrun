import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  NJ_COUNTIES_FIXTURES,
  NJ_COUNTIES_STATE_TEST_CASES,
} from '../../__fixtures__/nj/counties/index.ts';
import { BERGEN_COMMISSIONERS, NJ_COUNTY_OFFICES } from '../../__fixtures__/nj/counties/offices.ts';
import type { FixtureOffice } from '../../__fixtures__/nj/counties/offices.ts';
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
import { partRulesForTest } from '../../testing/part.ts';
import type { Citation, ContestRef, OfficeRef, RulesFixture, TrackKind } from '../../types.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';
import {
  NJ_COUNTY_ANNUAL,
  NJ_COUNTY_PARTISAN,
  NJ_COUNTY_RUN_PLAN_TYPES,
  NJ_COUNTY_TERM,
  njCountiesPart,
  njGeneral,
  njPrimary,
  statutoryPrimary,
} from './counties.ts';

/** The family test runs on the federal list (README "Rules parts" item 4). */
const rules = partRulesForTest('NJ', njCountiesPart);

const STATE_ONLY: ReadonlySet<string> = new Set(NJ_COUNTIES_STATE_TEST_CASES);
const fixtures: readonly RulesFixture[] = NJ_COUNTIES_FIXTURES.map((fixture) => ({
  ...fixture,
  cases: fixture.cases.filter((fixtureCase) => !STATE_ONLY.has(fixtureCase.id)),
}));

// The primary is the Tuesday next after the first Monday in June (June 2 to 8; June 10 in 2025 by
// P.L.2024, c.107). The primary petitions are due on the 71st day before it, always a Monday from
// March 23 to 29 (March 24 in 2025, 71 days before the June 3 date the act moved); the petitions of
// direct nomination are due on the primary day itself, a Tuesday from June 2 to 10. No New Jersey
// holiday (N.J.S.A. 36:1-1) and no federal holiday falls on a Monday from March 23 to 29 (Good
// Friday is a Friday) or on a Tuesday from June 2 to 10, so no published date can roll.
const PRIMARY_NEVER_ROLLS =
  'Due on the Monday 71 days before the Tuesday after the first Monday in June (March 23 to 29); no holiday falls on a Monday in that range.';
const DIRECT_NEVER_ROLLS =
  'Due on the primary day, the Tuesday after the first Monday in June (June 2 to 8, June 10 in 2025); no holiday falls on a Tuesday in that range.';

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'nj.nj_county_partisan.party_primary',
    trackSet: NJ_COUNTY_PARTISAN,
    track: 'party_primary',
    rolled: { never: true, fields: ['closesOn', 'petitionDue'], reason: PRIMARY_NEVER_ROLLS },
  },
  {
    id: 'nj.nj_county_partisan.independent',
    trackSet: NJ_COUNTY_PARTISAN,
    track: 'independent',
    rolled: { never: true, fields: ['closesOn', 'petitionDue'], reason: DIRECT_NEVER_ROLLS },
  },
];

const suite: StateSuiteInput = {
  state: 'NJ',
  rules,
  fixtures,
  declaredRules,
  officialHosts: ['nj.gov', 'dspace.njstatelib.org'],
  partisanOfficeTypes: [...new Set(NJ_COUNTY_OFFICES.map((office) => office.officeTypeId))],
  partyPrimaryExempt: false,
};

function office(fixture: FixtureOffice, id: string): OfficeRef {
  return fixtureOffice('NJ', fixture, id);
}

function refs(contests: readonly ContestRef[]): ContestRef[] {
  return contests.map(({ date, kind, party }) => ({ date, kind, party }));
}

function trackOf(contest: ContestRef, kind: TrackKind) {
  const found = rules
    .filingTracks({ office: office(BERGEN_COMMISSIONERS, 'tracks'), contest })
    .find((track) => track.track === kind);
  if (found === undefined) {
    throw new Error(`no ${kind} track on ${contest.date}`);
  }
  return found;
}

const anchor: Citation = {
  citation: 'certified result',
  sourceUrl: 'https://example.test/result',
  quote: 'result',
  validFrom: '2023-01-01',
  validTo: null,
};

/** An office on one of the part's schedules, with a result-derived cycle or none. */
function onSchedule(
  schedule: string,
  templateKey: string,
  officeTypeId: string,
  cycle: { first: number; every: number } | null,
): OfficeRef {
  return {
    ...office(BERGEN_COMMISSIONERS, templateKey),
    templateKey,
    officeTypeId,
    schedule,
    derivedCycle: cycle === null ? null : { ...cycle, citation: anchor },
  };
}

const years = (o: OfficeRef, from: number, to: number): number[] => {
  const out: number[] = [];
  for (let year = from; year <= to; year++) {
    if (rules.contests({ office: o, year }).length > 0) {
      out.push(year);
    }
  }
  return out;
};

const PRIMARY_2026: ContestRef = { date: '2026-06-02', kind: 'primary', party: 'republican' };
const GENERAL_2026: ContestRef = { date: '2026-11-03', kind: 'general', party: null };
const PRIMARY_2029: ContestRef = { date: '2029-06-05', kind: 'primary', party: 'democratic' };
const GENERAL_2029: ContestRef = { date: '2029-11-06', kind: 'general', party: null };

describe('New Jersey counties family rules', () => {
  it('fixtures reproduce the published calendars', async () => {
    await eachZone(() => {
      expect(checkMatchesCalendar(suite)).toEqual([]);
      expect(checkCitesStatute(suite)).toEqual([]);
      expect(checkValidFrom(suite)).toEqual([]);
      expect(checkThreeYearsAndRoll(suite)).toEqual([]);
      expect(checkCyclesPresent(suite)).toEqual([]);
      expect(checkOfficialSource(suite)).toEqual([]);
      expect(checkPartyAndIndependent(suite)).toEqual([]);
    });
    expect(await checkZoneProof(suite)).toEqual([]);
  });

  it('ids carry the family prefix', () => {
    expect(njCountiesPart.family).toBe('counties');
    const ids = [...njCountiesPart.schedules, ...njCountiesPart.trackSets];
    expect(ids).toEqual([NJ_COUNTY_ANNUAL, NJ_COUNTY_TERM, NJ_COUNTY_PARTISAN]);
    // Each is named by an entry of data/templates/nj/counties.yaml: the fragment's own test
    // (pipeline/stages/pilots/nj.counties.test.ts) checks it, since this package reads no template.
    for (const id of ids) {
      expect(id.startsWith('nj_county_'), id).toBe(true);
    }
  });

  it('one track of each kind', () => {
    for (const fixture of NJ_COUNTIES_FIXTURES) {
      for (const fixtureCase of fixture.cases) {
        const kinds = rules
          .filingTracks({
            office: office(fixtureCase.office, fixtureCase.id),
            contest: fixtureCase.contest,
          })
          .map((track) => track.track);
        expect(new Set(kinds).size, fixtureCase.id).toBe(kinds.length);
      }
    }
    expect(
      rules
        .filingTracks({ office: office(BERGEN_COMMISSIONERS, 'kinds'), contest: PRIMARY_2029 })
        .map((track) => track.track),
    ).toEqual(['party_primary']);
    expect(
      rules
        .filingTracks({ office: office(BERGEN_COMMISSIONERS, 'kinds'), contest: GENERAL_2029 })
        .map((track) => track.track),
    ).toEqual(['independent']);
  });

  it('run plans pass the shared check', () => {
    for (const officeTypeId of NJ_COUNTY_RUN_PLAN_TYPES) {
      for (const track of ['party_primary', 'independent'] as const) {
        const template = rules.runPlan(officeTypeId, track, '2026-01-15');
        if (template === null) {
          throw new Error(`no ${track} run plan for ${officeTypeId}`);
        }
        expect(() => {
          assertRunPlanTemplate(template, 'NJ');
        }).not.toThrow();
      }
    }
    expect(rules.runPlan('sheriff', 'write_in', '2026-01-15')).toBeNull();
    expect(rules.runPlan('sheriff', null, '2026-01-15')).toBeNull();
    expect(rules.runPlan('sheriff', 'party_primary', '2022-12-31')).toBeNull();
    expect(rules.runPlan('school-board', 'party_primary', '2026-01-15')).toBeNull();
  });

  it('run plan for a party-primary filer', () => {
    const template = rules.runPlan('county-clerk', 'party_primary', '2026-01-15');
    if (template === null) {
      throw new Error('no party-primary run plan for a county clerk');
    }
    expect(template.steps.map((s) => [s.id, s.when, s.anchor, s.formKinds])).toEqual([
      ['check_eligibility', 'always', null, []],
      ['choose_ballot_line', 'partisan', null, []],
      ['collect_signatures', 'signatures', 'petition_due', ['petition']],
      ['prepare_declaration', 'always', 'closes_on', ['declaration']],
      ['pay_filing_fee', 'fee', 'closes_on', []],
      ['file_paperwork', 'always', 'closes_on', []],
      ['confirm_on_ballot', 'always', null, []],
    ]);
    expect(template.steps.find((s) => s.id === 'collect_signatures')?.note?.ruleCitation).toBe(
      'N.J.S.A. 19:23-8(b)',
    );
    expect(template.steps.find((s) => s.id === 'file_paperwork')?.note?.ruleCitation).toBe(
      'N.J.S.A. 19:23-14',
    );
    assertRunPlanTemplate(template, 'NJ');
  });

  it('run plan for a direct-nomination filer', () => {
    const template = rules.runPlan('sheriff', 'independent', '2026-01-15');
    if (template === null) {
      throw new Error('no independent run plan for a sheriff');
    }
    expect(template.steps.map((s) => s.id)).toEqual([
      'check_eligibility',
      'choose_ballot_line',
      'collect_signatures',
      'prepare_declaration',
      'pay_filing_fee',
      'file_paperwork',
      'confirm_on_ballot',
    ]);
    expect(template.steps.find((s) => s.id === 'file_paperwork')?.note?.quote).toContain(
      'before 4:00 p.m. of the day of the holding of the primary election',
    );
    assertRunPlanTemplate(template, 'NJ');
  });

  it('one-time primary moves are versions', () => {
    // Worked by hand: the first Monday of June 2026 is June 1, so the primary is June 2; in 2029
    // June 4 and 5. In 2025 P.L.2024, c.107 moved the June 3 primary to June 10.
    expect(statutoryPrimary(2026)).toBe('2026-06-02');
    expect(statutoryPrimary(2029)).toBe('2029-06-05');
    expect(statutoryPrimary(2025)).toBe('2025-06-03');
    const moved = njPrimary(2025);
    expect(moved.value).toBe('2025-06-10');
    expect(moved.citation.citation).toContain('P.L.2024, c.107');
    expect([moved.citation.validFrom, moved.citation.validTo]).toEqual([
      '2025-01-01',
      '2025-12-31',
    ]);
    for (const fixture of NJ_COUNTIES_FIXTURES) {
      for (const contest of fixture.contests) {
        const primary = rules
          .contests({ office: office(contest.office, contest.id), year: contest.year })
          .find((c) => c.kind === 'primary');
        const expected = contest.expect.find((c) => c.kind === 'primary');
        expect(primary?.date, contest.id).toBe(expected?.date);
        expect(primary?.dateCitation.citation, contest.id).toBe(
          contest.year === 2025 ? moved.citation.citation : 'N.J.S.A. 19:2-1',
        );
      }
    }
    expect(njGeneral(2029)).toBe('2029-11-06');
  });

  it('the 2026 primary petition deadline', () => {
    // March 23, 2026 is the 71st day before June 2; the statute states the hour.
    const track = trackOf(PRIMARY_2026, 'party_primary');
    expect(track.closesOn.value).toBe('2026-03-23');
    expect(track.petitionDue?.value).toBe('2026-03-23');
    expect(track.closesTime?.value).toBe('16:00');
    expect(track.closesTime?.citation.quote).toContain('before 4:00 p.m.');
    expect(track.opensOn).toMatchObject({ kind: 'not_set_by_law', value: null });
    expect(track.petitionOpens).toBeNull();
    expect(track.whereToFile?.value).toBe('the county clerk');
    // In 2025 the deadline stayed 71 days before the June 3 date the act moved.
    const moved = trackOf(
      { date: '2025-06-10', kind: 'primary', party: 'democratic' },
      'party_primary',
    );
    expect(moved.closesOn.value).toBe('2025-03-24');
    expect(moved.closesOn.citation.citation).toContain('P.L.2024, c.107');
  });

  it('direct nomination petitions', () => {
    // Due before 4:00 p.m. on the 2026 primary day; declined at least 81 days before November 3.
    const track = trackOf(GENERAL_2026, 'independent');
    expect([track.closesOn.value, track.closesTime?.value]).toEqual(['2026-06-02', '16:00']);
    expect(track.withdrawalDeadline?.value).toBe('2026-08-14');
    expect(track.whereToFile?.citation.citation).toBe('N.J.S.A. 19:13-3');
    // 2029, worked by hand: June 5 and 81 days before November 6, a Friday.
    const later = trackOf(GENERAL_2029, 'independent');
    expect([later.closesOn.value, later.withdrawalDeadline?.value]).toEqual([
      '2029-06-05',
      '2029-08-17',
    ]);
  });

  it('petition signatures are fixed by statute where a rule kind holds them', () => {
    // N.J.S.A. 19:23-8(b): one per cent of the party's last Assembly primary vote or 300, whichever
    // is less, and never fewer than 150: the statutory range 150 to 300.
    expect(trackOf(PRIMARY_2026, 'party_primary').signatures?.value).toEqual({
      kind: 'range',
      min: 150,
      max: 300,
    });
    // Five per cent of the last Assembly vote, at most 250: no rule kind holds it.
    expect(trackOf(GENERAL_2026, 'independent').signatures).toBeNull();
  });

  it('a board elected in part is elected every year', () => {
    const board = onSchedule(
      NJ_COUNTY_ANNUAL,
      'county-commission-bergen',
      'county-commission',
      null,
    );
    expect(years(board, 2023, 2035)).toEqual([
      2023, 2024, 2025, 2026, 2027, 2028, 2029, 2030, 2031, 2032, 2033, 2034, 2035,
    ]);
    expect(refs(rules.contests({ office: board, year: 2029 }))).toEqual([
      { date: '2029-06-05', kind: 'primary', party: 'democratic' },
      { date: '2029-06-05', kind: 'primary', party: 'republican' },
      { date: '2029-11-06', kind: 'general', party: null },
    ]);
  });

  it('a term office is elected only on its cycle', () => {
    // A sheriff last elected in 2025 for three years: 2028, 2031, 2034.
    const sheriff = onSchedule(NJ_COUNTY_TERM, 'sheriff', 'sheriff', { first: 2025, every: 3 });
    expect(years(sheriff, 2026, 2035)).toEqual([2028, 2031, 2034]);
    // A clerk on a five-year cycle from 2024: 2029, 2034.
    const clerk = onSchedule(NJ_COUNTY_TERM, 'county-clerk', 'county-clerk', {
      first: 2024,
      every: 5,
    });
    expect(years(clerk, 2025, 2035)).toEqual([2029, 2034]);
    // With no cited or derived cycle there is no contest (D-923).
    const unknown = onSchedule(NJ_COUNTY_TERM, 'surrogate', 'county-row-other', null);
    expect(years(unknown, 2023, 2035)).toEqual([]);
  });

  it('the county canvass follows the general election', () => {
    const board = office(BERGEN_COMMISSIONERS, 'cert');
    const general = rules.certificationDate({ office: board, contest: GENERAL_2026 });
    expect(general?.value).toBe('2026-11-18');
    expect(general?.citation.citation).toBe('N.J.S.A. 19:19-1');
    expect(rules.certificationDate({ office: board, contest: PRIMARY_2026 })).toBeNull();
  });

  it('no write-in track without a filing rule', () => {
    for (const contest of [PRIMARY_2026, GENERAL_2026, PRIMARY_2029, GENERAL_2029]) {
      const kinds = rules
        .filingTracks({ office: office(BERGEN_COMMISSIONERS, 'write-in'), contest })
        .map((t) => t.track);
      expect(kinds.includes('write_in'), contest.date).toBe(false);
    }
  });

  it('no closing hour without a source', () => {
    for (const contest of [PRIMARY_2026, GENERAL_2026, PRIMARY_2029, GENERAL_2029]) {
      for (const track of rules.filingTracks({
        office: office(BERGEN_COMMISSIONERS, 'hour'),
        contest,
      })) {
        expect(track.closesTime?.citation.quote, contest.date).toContain('before 4:00 p.m.');
      }
    }
  });

  it('a runoff takes no filing, and the county code dates none', () => {
    const board = office(BERGEN_COMMISSIONERS, 'runoff');
    for (let year = 2023; year <= 2035; year++) {
      const kinds = rules.contests({ office: board, year }).map((c) => c.kind);
      expect(
        kinds.every((kind) => kind === 'primary' || kind === 'general'),
        String(year),
      ).toBe(true);
    }
    expect(
      rules.filingTracks({
        office: board,
        contest: { date: '2026-12-01', kind: 'general_runoff', party: null },
      }),
    ).toEqual([]);
  });

  it('leaves county pay to each county: the part gives no countyPay', () => {
    expect(njCountiesPart.countyPay).toBeUndefined();
    expect(rules.countyPay({ office: office(BERGEN_COMMISSIONERS, 'pay'), year: 2026 })).toBeNull();
  });

  it('answers only its own ids and years', () => {
    const other = { ...office(BERGEN_COMMISSIONERS, 'other'), schedule: 'nj_other' };
    expect(() =>
      njCountiesPart.contests({ office: other, year: 2026 }, (year) => rules.holidays(year)),
    ).toThrow(RangeError);
    expect(() =>
      rules.contests({ office: office(BERGEN_COMMISSIONERS, 'early'), year: 2022 }),
    ).toThrow(RangeError);
    const otherTracks = { ...office(BERGEN_COMMISSIONERS, 'other'), trackSet: 'nj_other' };
    expect(() =>
      njCountiesPart.filingTracks({ office: otherTracks, contest: GENERAL_2026 }, (year) =>
        rules.holidays(year),
      ),
    ).toThrow(RangeError);
  });

  it('no computed 2028 date in a fixture', () => {
    // A 2028 date is a fixture only once the Division of Elections publishes its timeline.
    for (const fixture of NJ_COUNTIES_FIXTURES) {
      const text = JSON.stringify(fixture);
      expect(/2028-\d\d-\d\d/.test(text), fixture.source.title).toBe(false);
    }
  });
});
