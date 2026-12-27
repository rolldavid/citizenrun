import { describe, expect, it } from 'vitest';
import { filingLevelOf, filingLevelSaid } from './filing-level.ts';

// The words of the filing rules of packages/rules, and whose officer each names.

const OWN = [
  'the municipal clerk',
  'the township clerk',
  'the town clerk',
  'the City Clerk',
  'the city or town clerk',
  'the clerk',
  'the city secretary',
  'the city recorder or town clerk',
  'the city auditor',
  'the municipal finance officer',
  'the Sioux Falls City Clerk',
  'the Carson City Clerk',
  'the city elections officer',
  'the city elections official',
  'the clerk of the municipality',
  'the clerk of the political subdivision',
  'the office of the village clerk',
  "the office of the municipal superintendent of the candidate's municipality",
  "the municipality's election superintendent, with the notice published in the municipality's official gazette",
  'check with your town recorder (municipal clerk or recorder; charter or ordinance may set different dates)',
  'the township clerk, who receives a party nominating petition for the office',
  'the mayor',
  'the school district clerk',
  'the school district business manager',
  'the business manager of the school district',
  'the clerk of the district',
  'the clerk of the board of education',
  'the clerk of the school district',
  'the secretary of the board',
  'the secretary of the school board',
  'the secretary of the board of education of the school district',
  'the secretary of the board of directors of the district',
  'the secretary of the board of trustees',
  'the secretary of the fire district',
  'the secretary of the district',
  'the secretary of the park district',
  'the municipal clerk or the clerk of the board of fire commissioners',
  'the municipal clerk or board of election commissioners',
  'the designated election official',
  'the designated election official of the special district, or, if none has been designated, the presiding officer or the secretary of its board of directors',
  'The registrars of voters of the municipality',
  'The registrar of voters of the party in the town',
  'The local board of canvassers of the city or town where the candidate is registered to vote',
  'the Baltimore City Board of Elections',
  'the Board of Elections in the City of New York',
  'the Board of Election Commissioners',
  'the Board of Election Commissioners of the City of Chicago',
  'the Kansas City Board of Election Commissioners or the Kansas City Clerk',
  'Honolulu Elections Division',
  'District of Columbia Board of Elections',
];

const COUNTY = [
  'the county clerk',
  'the county auditor',
  'the county auditor of the county',
  'the county board of elections',
  'the county board of voter registration and elections',
  'the county election board',
  'County election board',
  'the county election commission',
  'the county election commissioners',
  'the county election officer',
  'the county election officer of the home county of the school district',
  'the county election superintendent',
  'the county election administrator conducting the district election',
  'the county elections official',
  'the county elections officer',
  'the county commissioner of elections',
  'the county registrar',
  'the board of elections',
  'the board of elections of that county',
  'the local board of elections',
  'the local board of elections of the county',
  'the election administrator',
  'the election commissioner or county clerk',
  'the county clerk or election commissioner of the county in which the greater proportion in area of the district is located',
  'the clerk of the county commission',
  "the circuit clerk of the candidate's county of residence",
  'the supervisor of elections of the county in which the district is located, or the Department of State for a multicounty district',
  'the county auditor, or the Secretary of State where the district lies in more than one county',
  'the Secretary of State for a district of more than one county; otherwise the county clerk',
  'the lieutenant governor or the county clerk (for a multicounty district, the clerk in your county of residence)',
  'the county clerk of the county whose boundaries are conterminous with the school district',
  'the office of the county clerk',
  'General registrar of the county or city where the candidate resides',
  'the county election board of the county where supervision of the district is located, or of the county where the candidate resides',
];

const STATE = [
  'the Secretary of State',
  'the secretary of state',
  'The Secretary of the State',
  'Secretary of the Commonwealth',
  'the State Board of Elections',
  'the State Board',
  'the State Board of Election Commissioners',
  'the State Election Commission',
  'the Secretary of the State Election Board',
  'the Indiana Election Division',
  'Office of Elections',
  'the office of the elections commission',
  'the director of elections',
  'the director of elections or an election supervisor of a regional elections office',
  "the Department of State's Bureau of Elections in Lansing",
  'The Department of Elections office for New Castle County',
  'The Department of Elections office of the county where the school district’s superintendent has its office (Kent County for Milford and Smyrna, Sussex County for Woodbridge)',
];

const NOBODY = [
  'the clerk of court for the parish in which the candidate is registered to vote',
  'the judge of probate',
  'the county judge',
  'the county school superintendent',
  'the county officer for the community college district',
  'the clerk of the board of supervisors',
  'the county chair or the secretary, if any, of the county executive committee',
  'The county party chairman',
  // The local officer or the county's: the text leaves it open.
  'the secretary of the board where the district lies in more than one election authority; otherwise the county clerk of the county in which the candidate resides',
  'the school district election coordinator: the city or township clerk for a district in one city or township, otherwise the county clerk of the county where most of its registered electors reside',
];

const SAYS_NOTHING = [
  'the proper election authority',
  'the election authority',
  'the local election official',
  'the appropriate filing officer',
  'the filing office for the office sought',
  'the elections official responsible for the conduct of the election',
  'the authority responsible by law for conducting the election',
  'the election authority or political subdivision conducting the election',
];

describe('the officer a filing text names', () => {
  it.each([
    ['own', OWN],
    ['county', COUNTY],
    ['state', STATE],
    ['nobody', NOBODY],
    [null, SAYS_NOTHING],
  ] as const)('is %s', (level, texts) => {
    expect(texts.filter((text) => filingLevelSaid(text) !== level)).toEqual([]);
    expect(filingLevelSaid(null)).toBeNull();
  });
});

describe('whose election office is named', () => {
  const of = (unitKind: string, state: string, officeText: string | null, tracks: string[] = []) =>
    filingLevelOf({ unitKind, state, officeText, trackTexts: tracks });

  it("is decided by the office's own text, then by its rules where they agree", () => {
    expect(of('city', 'OH', 'the city clerk')).toBe('own');
    expect(of('township', 'MN', 'the municipal clerk')).toBe('own');
    expect(of('city', 'TX', 'the county clerk')).toBe('county');
    expect(of('school_district', 'NE', 'the Secretary of State')).toBeNull();
    expect(of('special_district', 'ID', 'the county clerk', ['the city clerk'])).toBe('county');
    expect(of('city', 'OH', null, ['the city clerk', 'the proper election authority'])).toBe('own');
    expect(of('special_district', 'ID', null, ['the county clerk', 'the city clerk'])).toBeNull();
  });

  it("is the county's without a text only where the state's rules send the kind to it", () => {
    for (const [kind, state] of [
      ['city', 'PA'],
      ['township', 'OH'],
      ['school_district', 'WA'],
    ] as const) {
      expect(of(kind, state, null), state).toBe('county');
    }
    for (const state of 'AZ CO ID IL MI MN MS ND NJ NM NV NY SD TX UT VT WI WY'.split(' ')) {
      expect(of('city', state, null), state).toBe('own');
      expect(of('township', state, null), state).toBe('own');
    }
    expect(of('special_district', 'WA', null)).toBe('own');
  });

  it("is a county's own for a county office, unless its text names somebody else", () => {
    expect(of('county', 'OH', null)).toBe('own');
    expect(of('county', 'OH', 'the board of elections')).toBe('own');
    expect(of('county', 'ME', 'the Secretary of State')).toBeNull();
    const chair = 'the county chair or the secretary, if any, of the county executive committee';
    expect(of('county', 'TX', chair)).toBeNull();
    expect(of('county', 'TX', null, ['the county judge'])).toBeNull();
    expect(of('county', 'MS', 'the clerk of the board of supervisors')).toBeNull();
  });

  it("is the state's own for a state office, whoever takes the filing", () => {
    expect(of('state', 'NC', 'the county board of elections')).toBe('own');
  });

  it('is nobody where the rule sends every local office to the clerk of court', () => {
    for (const kind of ['county', 'city', 'school_district']) {
      expect(of(kind, 'LA', null), kind).toBeNull();
    }
    expect(of('state', 'LA', 'the secretary of state')).toBe('own');
  });
});
