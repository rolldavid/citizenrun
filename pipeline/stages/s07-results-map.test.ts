import type { BElection } from '@citizenrun/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { zzTemplate } from '../__fixtures__/s04/zz-template-output.ts';
import type { MedslRow } from '../sources/medsl.ts';
import type { StateTemplate } from '../templates/schema.ts';
import { ContestTally, buildContestResult, medslKind } from './s07-results-aggregate.ts';
import {
  concurrentTopOffice,
  contestKind,
  emptyDateOffices,
  noteDateOffice,
  parseDistrictCode,
  resolveOffice,
  retentionOffices,
  retentionRuleOf,
  senateClassForYear,
  titleKey,
} from './s07-results-map.ts';
import type { MapContext, MapOffice } from './s07-results-map.ts';

/** A MapContext of the fixture state ZZ (FIPS 99) from fixture rows. */
function context(overrides: Partial<MapContext> = {}): MapContext {
  const offices = new Map<string, MapOffice[]>([
    [
      'tiger:cd:9901',
      [{ slug: 'zz-us-representative-district-1', officeTypeId: 'us-house', position: null }],
    ],
    [
      'tiger:sldl:99012',
      [
        { slug: 'zz-state-representative-12-position-1', officeTypeId: 'state-house', position: 1 },
        { slug: 'zz-state-representative-12-position-2', officeTypeId: 'state-house', position: 2 },
      ],
    ],
    [
      'tiger:sldu:99007',
      [{ slug: 'zz-state-senator-7', officeTypeId: 'state-senate', position: null }],
    ],
  ]);
  return {
    state: 'ZZ',
    stateFips: '99',
    senateByClass: new Map([
      [1, 'zz-us-senator-class-1'],
      [2, 'zz-us-senator-class-2'],
    ]),
    officesByDistrict: offices,
    statewideByType: new Map([
      [
        'statewide-executive-other',
        [
          { slug: 'zz-lieutenant-governor', title: 'Lieutenant Governor' },
          { slug: 'zz-state-auditor', title: 'State Auditor' },
        ],
      ],
      ['governor', [{ slug: 'zz-governor', title: 'Governor of Fixture State' }]],
    ]),
    officeMap: new Map([
      ['STATE HOUSE', 'state-house'],
      ['STATE SENATE', 'state-senate'],
      ['LIEUTENANT GOVERNOR', 'statewide-executive-other'],
      ['STATE AUDITOR', 'statewide-executive-other'],
      ['AGRICULTURE COMMISSIONER', 'statewide-executive-other'],
      ['GOVERNOR', 'governor'],
      ['ATTORNEY GENERAL', 'attorney-general'],
    ]),
    overlap: new Map([
      ['2024|cd|9901', 'tiger:cd:9901'],
      ['2024|sldl|99012', 'tiger:sldl:99012'],
      ['2024|sldu|99007', 'tiger:sldu:99007'],
    ]),
    pastFeatures: new Map([
      ['2024|cd', ['9901', '9902']],
      ['2018|cd', ['9900']],
    ]),
    ...overrides,
  };
}

function row(overrides: Partial<MedslRow>): MedslRow {
  return {
    year: 2024,
    stage: 'GEN',
    special: false,
    statePo: 'ZZ',
    office: 'US SENATE',
    district: 'STATEWIDE',
    candidate: 'Fixture Alpha',
    partyDetailed: null,
    partySimplified: 'DEMOCRAT',
    writein: false,
    votes: 1,
    magnitude: 1,
    date: '2024-11-05',
    dataverse: 'SENATE',
    mode: null,
    precinctKey: null,
    ...overrides,
  };
}

describe('the Senate', () => {
  it('senate classes follow the six-year cycle', () => {
    expect([2018, 2020, 2022, 2024].map(senateClassForYear)).toEqual([1, 2, 3, 1]);
  });

  it('a special Senate row maps to the other class when the state has the regular one', () => {
    expect(resolveOffice(row({ year: 2018 }), context())).toEqual({
      slug: 'zz-us-senator-class-1',
    });
    expect(resolveOffice(row({ year: 2018, special: true }), context())).toEqual({
      slug: 'zz-us-senator-class-2',
    });
    expect(resolveOffice(row({ year: 2020, special: true }), context())).toEqual({
      slug: 'zz-us-senator-class-1',
    });
  });

  it('is ambiguous when it does not', () => {
    // 2022 is a class 3 year and the state has no class 3 seat: no regular race, either seat possible.
    expect(resolveOffice(row({ year: 2022, special: true }), context())).toEqual({
      unmapped: 'senate_special_ambiguous',
    });
    expect(resolveOffice(row({ year: 2022 }), context())).toEqual({ unmapped: 'no_office' });
  });
});

describe('the House', () => {
  it('a House row maps through a 99% overlap and is unmapped without one', () => {
    const house = (district: string) => row({ dataverse: 'HOUSE', office: 'US HOUSE', district });
    expect(resolveOffice(house('001'), context())).toEqual({
      slug: 'zz-us-representative-district-1',
    });
    expect(resolveOffice(house('2'), context())).toEqual({ unmapped: 'district_overlap' });
    expect(resolveOffice(house('1A'), context())).toEqual({ unmapped: 'district_code' });
    expect(resolveOffice(house('001'), context({ officesByDistrict: new Map() }))).toEqual({
      unmapped: 'no_office',
    });
  });

  it("an at-large state's single feature is used whatever the number", () => {
    const atLarge = context({ overlap: new Map([['2018|cd|9900', 'tiger:cd:9901']]) });
    for (const district of ['AT-LARGE', '0', '1', 'STATEWIDE']) {
      expect(
        resolveOffice(
          row({ year: 2018, dataverse: 'HOUSE', office: 'US HOUSE', district, date: '2018-11-06' }),
          atLarge,
        ),
      ).toEqual({ slug: 'zz-us-representative-district-1' });
    }
  });

  it("an at-large state's row with an empty or unreadable district takes the single feature", () => {
    const atLarge = context({ overlap: new Map([['2018|cd|9900', 'tiger:cd:9901']]) });
    for (const district of ['', '  ', '1A']) {
      expect(
        resolveOffice(
          row({ year: 2018, dataverse: 'HOUSE', office: 'US HOUSE', district, date: '2018-11-06' }),
          atLarge,
        ),
      ).toEqual({ slug: 'zz-us-representative-district-1' });
    }
  });

  it('an empty district in a state of several districts is still district_code', () => {
    const house = row({ dataverse: 'HOUSE', office: 'US HOUSE', district: '' });
    expect(resolveOffice(house, context())).toEqual({ unmapped: 'district_code' });
    // With no past layer for the year, the text alone decides.
    expect(resolveOffice(house, context({ pastFeatures: new Map() }))).toEqual({
      unmapped: 'district_code',
    });
  });
});

describe('legislative and statewide rows', () => {
  it('a legislative position is read from the district text', () => {
    expect(parseDistrictCode('012, POSITION 2')).toEqual({ number: 12, position: 2 });
    expect(parseDistrictCode('7')).toEqual({ number: 7, position: null });
    expect(parseDistrictCode('7A')).toBeNull();
    expect(parseDistrictCode(' 12 pos. 1 ')).toEqual({ number: 12, position: 1 });
    expect(parseDistrictCode('At-Large')).toEqual({ number: 0, position: null });
  });

  it('a Washington House row maps to the office of its position, and a row with no position is unmatched', () => {
    const house = (district: string) =>
      row({ dataverse: 'STATE', office: 'STATE HOUSE', district });
    expect(resolveOffice(house('012, POSITION 2'), context())).toEqual({
      slug: 'zz-state-representative-12-position-2',
    });
    expect(resolveOffice(house('12'), context())).toEqual({ unmapped: 'position' });
    expect(resolveOffice(house('12, POSITION 3'), context())).toEqual({ unmapped: 'position' });
    const senate = row({ dataverse: 'STATE', office: 'STATE SENATE', district: '007' });
    expect(resolveOffice(senate, context())).toEqual({ slug: 'zz-state-senator-7' });
  });

  it('a statewide type with two offices is matched by title and is ambiguous otherwise', () => {
    const statewide = (office: string) => row({ dataverse: 'STATE', office });
    expect(resolveOffice(statewide('LIEUTENANT GOVERNOR'), context())).toEqual({
      slug: 'zz-lieutenant-governor',
    });
    expect(resolveOffice(statewide('STATE AUDITOR'), context())).toEqual({
      slug: 'zz-state-auditor',
    });
    expect(resolveOffice(statewide('AGRICULTURE COMMISSIONER'), context())).toEqual({
      unmapped: 'statewide_ambiguous',
    });
    // One office of the type takes the row whatever its title.
    expect(resolveOffice(statewide('GOVERNOR'), context())).toEqual({ slug: 'zz-governor' });
    expect(resolveOffice(statewide('ATTORNEY GENERAL'), context())).toEqual({
      unmapped: 'no_office',
    });
    expect(titleKey('Lieutenant  Governor (2nd)')).toBe('LIEUTENANT GOVERNOR ND');
  });

  it('an office string with no map entry is office_string', () => {
    expect(
      resolveOffice(row({ dataverse: 'STATE', office: 'COURT OF APPEALS JUDGE' }), context()),
    ).toEqual({ unmapped: 'office_string' });
  });
});

describe('the concurrent top office', () => {
  it('takes the first that applies among the rows of a date', () => {
    const officeMap = context().officeMap;
    const levels = new Map([
      ['governor', 'state'],
      ['statewide-executive-other', 'state'],
      ['state-house', 'state'],
    ]);
    const seen = emptyDateOffices();
    expect(concurrentTopOffice(seen)).toBe('local');
    noteDateOffice(seen, { dataverse: 'HOUSE', office: 'US HOUSE' }, officeMap, levels);
    expect(concurrentTopOffice(seen)).toBe('federal');
    noteDateOffice(seen, { dataverse: 'STATE', office: 'STATE HOUSE' }, officeMap, levels);
    expect(concurrentTopOffice(seen)).toBe('legislature');
    noteDateOffice(seen, { dataverse: 'STATE', office: 'STATE AUDITOR' }, officeMap, levels);
    expect(concurrentTopOffice(seen)).toBe('statewide');
    noteDateOffice(seen, { dataverse: 'STATE', office: 'GOVERNOR' }, officeMap, levels);
    expect(concurrentTopOffice(seen)).toBe('governor');
    noteDateOffice(seen, { dataverse: 'PRESIDENT', office: 'US PRESIDENT' }, officeMap, levels);
    expect(concurrentTopOffice(seen)).toBe('president');
  });
});

describe('retention contests', () => {
  const JUDGE = 'zz-fixture-state-associate-trial-judge-fixture-east-counties';
  const ELECTED_JUDGE = 'zz-fixture-state-trial-judge-fixture-east-counties';
  const REFS = [
    { slug: JUDGE, template_key: 'associate-judge-east' },
    { slug: ELECTED_JUDGE, template_key: 'trial-judge-east' },
  ];
  const ELECTIONS: readonly Pick<BElection, 'office_key' | 'election_date' | 'kind'>[] = [
    { office_key: JUDGE, election_date: '2026-11-03', kind: 'retention' },
    { office_key: JUDGE, election_date: '2028-11-07', kind: 'retention' },
    { office_key: ELECTED_JUDGE, election_date: '2028-11-07', kind: 'general' },
  ];
  const JUDGES = context({
    statewideByType: new Map([
      [
        'trial-judge',
        [
          { slug: ELECTED_JUDGE, title: 'Trial Judge, Fixture East Counties' },
          { slug: JUDGE, title: 'Associate Trial Judge, Fixture East Counties' },
        ],
      ],
    ]),
    officeMap: new Map([
      ['ASSOCIATE TRIAL JUDGE, FIXTURE EAST COUNTIES', 'trial-judge'],
      ['TRIAL JUDGE, FIXTURE EAST COUNTIES', 'trial-judge'],
    ]),
  });

  let template: StateTemplate;
  beforeAll(async () => {
    template = await zzTemplate();
  });

  /** One precinct's row of the fixture STATE file for the judge's 2028 question. */
  function judgeRow(candidate: string, votes: number, precinctKey: string): MedslRow {
    return row({
      year: 2028,
      date: '2028-11-07',
      dataverse: 'STATE',
      office: 'ASSOCIATE TRIAL JUDGE, FIXTURE EAST COUNTIES',
      candidate,
      partySimplified: 'NONPARTISAN',
      votes,
      precinctKey,
    });
  }

  it("a fixture STATE row set for the ZZ retention office maps to a retention result by the template's rule", () => {
    const retention = retentionOffices({ elections: ELECTIONS, refs: REFS, template });
    const rows = [
      judgeRow('YES', 350, 'P1'),
      judgeRow('NO', 250, 'P1'),
      judgeRow('UNDERVOTES', 40, 'P1'),
      judgeRow('YES', 250, 'P2'),
      judgeRow('NO', 150, 'P2'),
    ];
    let tally: ContestTally | null = null;
    for (const item of rows) {
      const resolved = resolveOffice(item, JUDGES);
      expect(resolved).toEqual({ slug: JUDGE });
      if (!('slug' in resolved)) continue;
      const kind = medslKind(item.stage, item.special);
      expect(kind).toBe('general');
      if (kind === null) continue;
      tally ??= new ContestTally(
        resolved.slug,
        item.date,
        contestKind(kind, resolved.slug, item.date, retention),
        null,
      );
      tally.add({
        candidate: item.candidate,
        votes: item.votes,
        writein: item.writein,
        magnitude: item.magnitude,
        party: null,
      });
    }
    expect(tally?.kind).toBe('retention');
    if (tally === null) return;
    const result = buildContestResult(tally.input(), retentionRuleOf(JUDGE, retention), {
      turnoutClass: 'presidential_general',
      sourceUrl: 'https://doi.org/10.7910/DVN/NYTPDU',
      checkedAt: '2028-11-30T12:00:00.000Z',
      electionKeys: new Set([`${JUDGE}|2028-11-07|retention|`]),
    });
    expect(result).toMatchObject({
      row: {
        source_key: `${JUDGE}|2028-11-07|retention|`,
        election_key: `${JUDGE}|2028-11-07|retention|`,
        kind: 'retention',
        turnout_class: 'presidential_general',
        yes_votes: 600,
        no_votes: 400,
        total_votes: 1000,
        retained: true,
        winner_votes: null,
        candidates: null,
      },
    });
  });

  it("the retention office carries the template's 60 percent at-least rule; the elected judge has none", () => {
    const retention = retentionOffices({ elections: ELECTIONS, refs: REFS, template });
    expect(retentionRuleOf(JUDGE, retention)).toEqual({
      threshold_pct: 60,
      comparison: 'at_least',
    });
    expect(retention.get(JUDGE)?.dates).toEqual(new Set(['2026-11-03', '2028-11-07']));
    expect(retention.has(ELECTED_JUDGE)).toBe(false);
    expect(retentionRuleOf(ELECTED_JUDGE, retention)).toBeNull();
  });

  it('without a template the office still holds its dates, with no rule', () => {
    const retention = retentionOffices({ elections: ELECTIONS, refs: REFS, template: null });
    expect(retention.get(JUDGE)?.rule).toBeNull();
    expect(contestKind('general', JUDGE, '2028-11-07', retention)).toBe('retention');
  });

  it('only a date with a retention election makes a retention contest', () => {
    const retention = retentionOffices({ elections: ELECTIONS, refs: REFS, template });
    expect(contestKind('general', JUDGE, '2024-11-05', retention)).toBe('general');
    expect(contestKind('general', ELECTED_JUDGE, '2028-11-07', retention)).toBe('general');
    expect(contestKind('special', 'zz-governor', '2028-11-07', retention)).toBe('special');
  });
});
