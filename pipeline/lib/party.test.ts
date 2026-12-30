import { PartySchema } from '@citizenrun/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { FEC_PARTY_CODES } from '../filings/adapters/fec/status-map.ts';
import { loadParties } from './data-files.ts';
import type { PartiesFile } from './data-files.ts';
import { PARTY_LABEL_RANK, normaliseParty, normalisePartyLines, partyName } from './party.ts';
import type { PrintedPartyLabel } from './party.ts';

let parties: PartiesFile;

beforeAll(async () => {
  parties = await loadParties();
});

describe('normaliseParty', () => {
  it.each([
    ['Democratic Party', 'democratic'],
    ['D', 'democratic'],
    ['R', 'republican'],
    ['Dem.', 'democratic'],
    ['Rep.', 'republican'],
    ['LBT', 'libertarian'],
    ['WOR', 'working_families'],
    ['WFP', 'working_families'],
    ['Dem-NPL', 'democratic_nonpartisan_league'],
    ['Prefers Republican Party', 'republican'],
    ['NPP', 'independent'],
    ['NPA', 'independent'],
    ['No Party', 'independent'],
    ['No Party Affiliation', 'independent'],
    ['No Party Preference', 'independent'],
    ['Indep. Party', 'independent'],
    ['Unenrolled', 'independent'],
    ['Non-Partisan', null],
    ['NON PARTISAN', null],
    ['Petitioning', null],
    ['Petitioning Candidate', null],
    ['Write In', null],
    ['JUD', null],
    ['DEM/REP', null],
    ['Democratic/Republican', null],
    ['Democratic, Republican', null],
    ['', null],
    ['  GOP ', 'republican'],
    ['Working Families', 'working_families'],
    ['Working Families Party', 'working_families'],
    ['1st Choice', 'st_choice'],
    ['Green   Party', 'green'],
    ['   ', null],
    ['123', null],
  ])('%j gives %j', (label, expected) => {
    expect(normaliseParty(label, parties)).toBe(expected);
  });

  it('cuts a long label to a valid party key of at most 40 characters', () => {
    const label = 'The Very Long Name Of A Party That Nobody Has Heard Of Yet!';
    expect(label.length).toBeGreaterThanOrEqual(59);
    const key = normaliseParty(`${label} `, parties);
    expect(key).not.toBeNull();
    expect((key ?? '').length).toBeLessThanOrEqual(40);
    expect(key?.endsWith('_')).toBe(false);
    expect(PartySchema.safeParse(key).success).toBe(true);
  });

  it('never maps a label to a party it does not name', () => {
    expect(normaliseParty('Democratic Socialists', parties)).toBe('democratic_socialists');
    expect(normaliseParty('Independent American', parties)).toBe('independent_american');
  });

  it.each([
    ['DFL', 'democratic_farmer_labor'],
    ['CON', 'constitution'],
    ['WTP', 'we_the_people'],
    ['UN', 'independent'],
    ['NOP', 'independent'],
    ['UNK', null],
    ['NNE', null],
    ['OTH', null],
    ['W', null],
    ['NPA', 'independent'],
  ])('reads the FEC party code %j as %j', (code, expected) => {
    expect(normaliseParty(code, parties)).toBe(expected);
  });

  it('splits multi-party fusion labels into ordered party lines', () => {
    expect(normalisePartyLines('DEM/REP', parties)).toEqual(['democratic', 'republican']);
    expect(normalisePartyLines('Democratic/Republican', parties)).toEqual([
      'democratic',
      'republican',
    ]);
    expect(normalisePartyLines('Democratic, Republican', parties)).toEqual([
      'democratic',
      'republican',
    ]);
    expect(normalisePartyLines('Republican, Conservative', parties)).toEqual([
      'republican',
      'conservative',
    ]);
    expect(normalisePartyLines('Democratic', parties)).toEqual(['democratic']);
    expect(normalisePartyLines('Write In', parties)).toEqual([]);
  });

  it('reads every FEC party code as the FEC adapter does, except NPA, NPP, NA, TX and D/C', () => {
    const differ = Object.entries(FEC_PARTY_CODES)
      .filter(([code, key]) => normaliseParty(code, parties) !== key)
      .map(([code]) => code);
    // NPA and NPP map to independent in the register; NA and TX are non-party tokens outside FEC;
    // D/C is not a label it can hold.
    expect(differ.sort()).toEqual(['D/C', 'NA', 'NPA', 'NPP', 'TX']);
  });

  it('maps New York CON and C to conservative while keeping CON as constitution in South Carolina and Kentucky', () => {
    expect(normaliseParty('CON', parties, 'NY')).toBe('conservative');
    expect(normaliseParty('C', parties, 'NY')).toBe('conservative');
    expect(normaliseParty('WF', parties, 'NY')).toBe('working_families');
    expect(normaliseParty('CON', parties, 'SC')).toBe('constitution');
    expect(normaliseParty('CON', parties, 'KY')).toBe('constitution');
    expect(normaliseParty('CON', parties)).toBe('constitution');
    expect(normaliseParty('AI', parties, 'CA')).toBe('american_independent');
    expect(normaliseParty('PF', parties, 'CA')).toBe('peace_and_freedom');
    expect(normaliseParty('AI', parties, 'AK')).toBe('alaskan_independence');
    expect(normaliseParty('UAF', parties, 'CO')).toBe('independent');
    expect(normaliseParty('NPL', parties, 'ND')).toBe('democratic_nonpartisan_league');
  });

  it.each([
    'NA',
    'N/A',
    'N / A',
    'INC',
    'Incumbent',
    'Vacant',
    'Not Listed',
    'NOPTY',
    'No Party Designated',
    'Not Applicable',
    'None Listed',
    'TX',
  ])('treats non-party placeholder %j as null rather than inventing a party', (token) => {
    expect(normaliseParty(token, parties)).toBeNull();
    expect(normaliseParty(token, parties, 'NY')).toBeNull();
    expect(normalisePartyLines(token, parties)).toEqual([]);
  });

  it('splits Vermont Democratic/Progressive fusion labels into two ordered party lines', () => {
    expect(normalisePartyLines('Democratic/Progressive', parties, 'VT')).toEqual([
      'democratic',
      'progressive',
    ]);
    expect(normalisePartyLines('Prog/Dem', parties, 'VT')).toEqual(['progressive', 'democratic']);
    expect(normalisePartyLines('DEM/PROG', parties, 'VT')).toEqual(['democratic', 'progressive']);
    expect(normalisePartyLines('P/D', parties, 'VT')).toEqual(['progressive', 'democratic']);
    expect(normaliseParty('DEM/PROG', parties, 'VT')).toBeNull();
  });
});

describe('partyName', () => {
  const printed = (
    key: string,
    label: string,
    rank: number,
    source_url: string | null = `https://example.org/${String(rank)}`,
  ): PrintedPartyLabel => ({ key, label, rank, source_url });

  it("returns the register's official name and its source", () => {
    expect(
      partyName('democratic', parties, [printed('democratic', 'DEM', PARTY_LABEL_RANK.filings)]),
    ).toEqual({
      name: 'Democratic Party',
      source_url: 'https://www.fec.gov/campaign-finance-data/party-code-descriptions/',
    });
  });

  it('with no register entry, the filings label beats a results label', () => {
    expect(Object.hasOwn(parties.names, 'working_families')).toBe(false);
    const labels = [
      printed('working_families', 'WORKING FAMILIES', PARTY_LABEL_RANK.results),
      printed('working_families', 'Working Families Party', PARTY_LABEL_RANK.filings),
      printed('working_families', 'Working Families', PARTY_LABEL_RANK.datasets),
    ];
    expect(partyName('working_families', parties, labels)).toEqual({
      name: 'Working Families Party',
      source_url: 'https://example.org/0',
    });
    expect(partyName('working_families', parties, [...labels].reverse())).toEqual({
      name: 'Working Families Party',
      source_url: 'https://example.org/0',
    });
  });

  it('a results label beats a dataset label', () => {
    expect(
      partyName('justice_for_all', parties, [
        printed('justice_for_all', 'Justice for All', PARTY_LABEL_RANK.datasets),
        printed('justice_for_all', 'JUSTICE FOR ALL', PARTY_LABEL_RANK.results),
      ]),
    ).toEqual({ name: 'JUSTICE FOR ALL', source_url: 'https://example.org/1' });
  });

  it('on a tie of rank the choice does not depend on the order of the labels', () => {
    const a = printed('forward', 'Forward', PARTY_LABEL_RANK.filings, 'https://example.org/b');
    const b = printed(
      'forward',
      'Forward Party',
      PARTY_LABEL_RANK.filings,
      'https://example.org/a',
    );
    const c = printed('forward', 'Forward', PARTY_LABEL_RANK.filings, null);
    expect(partyName('forward', parties, [a, b, c])).toEqual(
      partyName('forward', parties, [c, b, a]),
    );
    expect(partyName('forward', parties, [b, c, a])).toEqual({
      name: 'Forward',
      source_url: 'https://example.org/b',
    });
  });

  it("ignores another key's labels and blank labels", () => {
    expect(
      partyName('forward', parties, [
        printed('reform', 'Reform', PARTY_LABEL_RANK.filings),
        printed('forward', '  ', PARTY_LABEL_RANK.filings),
      ]),
    ).toBeNull();
  });

  it('with neither a register entry nor a printed label, null', () => {
    expect(partyName('working_families', parties, [])).toBeNull();
  });

  it('never names independent', () => {
    expect(Object.hasOwn(parties.names, 'independent')).toBe(false);
  });

  it('a name read from a prototype key is not a register entry', () => {
    expect(partyName('constructor', parties, [])).toBeNull();
  });
});
