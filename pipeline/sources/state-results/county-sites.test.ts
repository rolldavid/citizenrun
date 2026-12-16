// County sites' results placed through the contest inventory's rules (PIPE-results-state rule 1,
// PIPE-contest-inventory): Oakland County's Clarity exports and Volusia County's Enhanced Voting
// export, cut from the files the history run stored, against their counties' units and offices.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ContestOffice, ParseContext } from '../../filings/types.ts';
import { loadLocalContestRules } from '../../stages/contests/rules.ts';
import { foldUnitName } from '../../stages/contests/resolve.ts';
import type { InventoryOfficeRef, UnitIndexEntry } from '../../stages/contests/resolve.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import { parseEnhancedVotingData } from '../enhanced-voting.ts';
import { claritySource, parseClarityDetailXml } from './clarity.ts';
import { resolveResultContest, siteCountyFips } from './contest.ts';
import type { InventoryResolveContext } from './contest.ts';
import { OAKLAND_OFFICE_REFS, OAKLAND_PARSE, OAKLAND_UNITS } from './oakland.fixtures.ts';
import type { ContestTally } from './types.ts';

const MI_DIR = join(import.meta.dirname, '../../__fixtures__/state-results/mi');
const FL_DIR = join(import.meta.dirname, '../__fixtures__/enhanced-voting');

const MI_SOURCE = claritySource('MI', 'county');

async function oakland(date: string): Promise<{ tallies: readonly ContestTally[]; url: string }> {
  const { bytes, meta } = await readSavedSample(join(MI_DIR, `oakland-${date}-detailxml-cut.zip`));
  return { tallies: await MI_SOURCE.parse(bytes, date), url: meta.url };
}

async function context(
  state: string,
  units: readonly UnitIndexEntry[],
  offices: readonly InventoryOfficeRef[],
): Promise<InventoryResolveContext> {
  const rules = (await loadLocalContestRules()).filter((rule) => rule.state === state);
  return { rules, units, offices };
}

/** Each contest's name, party and placed office (null: none), in the export's order. */
function placements(
  state: 'MI' | 'FL',
  tallies: readonly ContestTally[],
  date: string,
  url: string,
  parse: ParseContext,
  inventory: InventoryResolveContext,
  source: Parameters<typeof resolveResultContest>[5],
): (readonly [string, string | null, string | null])[] {
  return tallies.map((tally) => {
    const placed = resolveResultContest(state, tally, date, url, parse, source, inventory);
    return [tally.contestName, placed?.party ?? null, placed?.officeSlug ?? null] as const;
  });
}

describe('Oakland County’s Clarity exports (clarity-enr)', () => {
  it('reads a county site’s party code ending a primary contest’s name as its party', async () => {
    const { tallies } = await oakland('2024-08-06');
    expect(tallies.map((t) => [t.contestName, t.partyText, t.jurisdictionText])).toEqual([
      ['County Commissioner 1st District - Rep', 'Rep', 'Oakland'],
      ['Representative in State Legislature 68th District - Rep', 'Rep', 'Oakland'],
      ['Supervisor Novi Township - Dem', 'Dem', 'Oakland'],
      ['Supervisor Rose Township - Rep', 'Rep', 'Oakland'],
      ['Treasurer Addison Township - Rep', 'Rep', 'Oakland'],
      ['Trustee Addison Township - Rep', 'Rep', 'Oakland'],
    ]);
    const { tallies: general } = await oakland('2024-11-05');
    expect(general.every((t) => t.partyText === null)).toBe(true);
  });

  it('names its county by the site’s region', () => {
    expect(siteCountyFips('Oakland', OAKLAND_UNITS)).toBe('26125');
    expect(siteCountyFips('Oakland County', OAKLAND_UNITS)).toBe('26125');
    expect(siteCountyFips('Ogemaw', OAKLAND_UNITS)).toBeNull();
    expect(siteCountyFips(null, OAKLAND_UNITS)).toBeNull();
  });

  it('places the county’s, townships’ and villages’ offices, and no state or federal office', async () => {
    const inventory = await context('MI', OAKLAND_UNITS, OAKLAND_OFFICE_REFS);
    const primary = await oakland('2024-08-06');
    expect(
      placements(
        'MI',
        primary.tallies,
        '2024-08-06',
        primary.url,
        OAKLAND_PARSE,
        inventory,
        MI_SOURCE,
      ),
    ).toEqual([
      [
        'County Commissioner 1st District - Rep',
        'republican',
        'mi-oakland-county-commissioner-district-1',
      ],
      // A county site holds only its county's votes of a district's contest: never placed.
      ['Representative in State Legislature 68th District - Rep', null, null],
      ['Supervisor Novi Township - Dem', 'democratic', 'mi-novi-township-supervisor'],
      // Two Rose townships: the site's county is Oakland's.
      ['Supervisor Rose Township - Rep', 'republican', 'mi-rose-township-supervisor'],
      // A township's clerk and treasurer share a type: the rule's title picks the treasurer.
      ['Treasurer Addison Township - Rep', 'republican', 'mi-addison-township-treasurer'],
      // A general law township's trustees have no office yet: never its supervisor's.
      ['Trustee Addison Township - Rep', null, null],
    ]);
    const rose = OAKLAND_PARSE.offices.find((o) => o.slug === 'mi-rose-township-supervisor');
    expect(rose?.jurisdictionKey).toBe('census:128512');

    const general = await oakland('2024-11-05');
    expect(
      placements(
        'MI',
        general.tallies,
        '2024-11-05',
        general.url,
        OAKLAND_PARSE,
        inventory,
        MI_SOURCE,
      ),
    ).toEqual([
      ['Clerk Novi Township', null, 'mi-novi-township-clerk'],
      // A village's council members are its trustees.
      ['Council Member Village of Oxford', null, 'mi-oxford-village-trustee'],
      ['President Village of Milford', null, 'mi-milford-village-president'],
      ['Representative in State Legislature 68th District', null, null],
      ['Supervisor Novi Township', null, 'mi-novi-township-supervisor'],
      ['Treasurer Village of Leonard', null, 'mi-leonard-village-treasurer'],
      ['Trustee Village of Ortonville', null, 'mi-ortonville-village-trustee'],
    ]);
  });

  it('places no unit the Census lists in another county, as its votes there are not the site’s', async () => {
    // Oakland's Rose township listed in Ogemaw: the site holds only part of its votes.
    const elsewhere = OAKLAND_UNITS.map((unit) =>
      unit.key === 'census:128512' ? { ...unit, countyGeoids: ['26129'] } : unit,
    );
    const inventory = await context('MI', elsewhere, OAKLAND_OFFICE_REFS);
    const { tallies, url } = await oakland('2024-08-06');
    const rose = tallies.find((t) => t.contestName === 'Supervisor Rose Township - Rep');
    if (rose === undefined) throw new Error('no Rose township contest');
    expect(
      resolveResultContest('MI', rose, '2024-08-06', url, OAKLAND_PARSE, MI_SOURCE, inventory),
    ).toBeNull();
  });
});

/** Volusia County's unit and its council's offices: rows of the FL stage outputs (2026-12-16). */
const VOLUSIA_UNIT: UnitIndexEntry = {
  key: 'census:194474',
  kind: 'county',
  name: 'Volusia County',
  folded: foldUnitName('Volusia County', []),
  countyGeoids: ['12127'],
  active: true,
};

const VOLUSIA_SEATS = [1, 2, 3, 4, 5];

const VOLUSIA_REFS: readonly InventoryOfficeRef[] = VOLUSIA_SEATS.map((seat) => ({
  slug: `fl-volusia-county-commissioner-district-${String(seat)}`,
  identity: `census:194474|county-commissioner-district-${String(seat)}|parent_fallback:census:194474:district-${String(seat)}`,
  jurisdiction_key: 'census:194474',
  office_type_id: 'county-commission',
  district_key: `parent_fallback:census:194474:district-${String(seat)}`,
  title: `Volusia County Commissioner, District ${String(seat)}`,
}));

const VOLUSIA_OFFICES: readonly ContestOffice[] = VOLUSIA_REFS.map((ref) => ({
  slug: ref.slug,
  title: ref.title ?? '',
  jurisdictionKey: ref.jurisdiction_key,
  districtKey: ref.district_key,
  officeTypeId: ref.office_type_id,
  seats: 1,
  placeholder: false,
}));

describe('Volusia County’s Enhanced Voting export (enhanced-voting)', () => {
  it('places the county council’s district seats, and no state, federal or city office', async () => {
    const { bytes, meta } = await readSavedSample(
      join(FL_DIR, 'volusia-county-fl-2026GeneralElection-data-cut.json'),
    );
    const { tallies } = parseEnhancedVotingData(bytes, 'county', 'enhanced-voting');
    const inventory = await context('FL', [VOLUSIA_UNIT], VOLUSIA_REFS);
    const parse: ParseContext = { ...OAKLAND_PARSE, state: 'FL', offices: VOLUSIA_OFFICES };
    const source = {
      id: 'enhanced-voting' as const,
      resolver: 'inventory' as const,
      severalPerDate: true,
    };
    const placed = placements('FL', tallies, '2026-11-03', meta.url, parse, inventory, source);
    expect(placed.filter(([, , slug]) => slug !== null)).toEqual([
      ['County Council Member District 1', null, 'fl-volusia-county-commissioner-district-1'],
    ]);
    expect(placed.map(([name]) => name)).toEqual(
      expect.arrayContaining([
        'United States Senator',
        'Representative in Congress District 6',
        'Mayor Deltona',
      ]),
    );
  });
});

/** A Texas county and its commissioners court and judge, shaped as the TX template's stage 4 rows. */
const TX_COUNTY: UnitIndexEntry = {
  key: 'census:900001',
  kind: 'county',
  name: 'Fixture County',
  folded: foldUnitName('Fixture County', []),
  countyGeoids: ['48999'],
  active: true,
};

const TX_REFS: readonly InventoryOfficeRef[] = [
  ...[1, 2].map((n) => ({
    slug: `tx-fixture-county-commissioner-precinct-${String(n)}`,
    identity: `census:900001|county-commissioner-precinct-${String(n)}|parent_fallback:census:900001:precinct-${String(n)}`,
    jurisdiction_key: 'census:900001',
    office_type_id: 'county-commission',
    district_key: `parent_fallback:census:900001:precinct-${String(n)}`,
    title: `Fixture County Commissioner, Precinct ${String(n)}`,
  })),
  {
    slug: 'tx-fixture-county-judge',
    identity: 'census:900001|county-judge|tiger:county:48999',
    jurisdiction_key: 'census:900001',
    office_type_id: 'county-executive',
    district_key: 'tiger:county:48999',
    title: 'Fixture County Judge',
  },
];

const TX_OFFICES: readonly ContestOffice[] = TX_REFS.map((ref) => ({
  slug: ref.slug,
  title: ref.title ?? '',
  jurisdictionKey: ref.jurisdiction_key,
  districtKey: ref.district_key,
  officeTypeId: ref.office_type_id,
  seats: 1,
  placeholder: false,
}));

/** A joint primary's detail XML as a Texas county site writes it: each party's contest under one text. */
function txJointPrimary(): Uint8Array {
  const contest = (key: number, text: string, party: string): string =>
    `<Contest key="${String(key)}" text="${text}" voteFor="1" isQuestion="false">` +
    `<Choice key="${String(key)}1" text="Fixture Candidate ${String(key)}A" party="${party}" totalVotes="7" />` +
    `<Choice key="${String(key)}2" text="Fixture Candidate ${String(key)}B" party="${party}" totalVotes="3" /></Contest>\r\n`;
  return Buffer.from(
    '<?xml version="1.0"?>\r\n<ElectionResult>\r\n<Timestamp>3/2/2022 1:00:00 AM CST</Timestamp>\r\n' +
      '<ElectionName>Primary Election March 1, 2022</ElectionName>\r\n<ElectionDate>3/1/2022</ElectionDate>\r\n' +
      '<Region>Fixture</Region>\r\n' +
      contest(1, 'County Judge', 'REP') +
      contest(2, 'County Judge', 'DEM') +
      contest(3, 'County Commissioner, Precinct No. 2', 'REP') +
      contest(4, 'State Representative, District 90', 'DEM') +
      '</ElectionResult>\r\n',
    'utf8',
  );
}

describe('a Texas county site’s Clarity export (clarity-enr)', () => {
  it('places each party’s contest of a joint primary, and a commissioner by the precinct number', async () => {
    const tallies = parseClarityDetailXml(txJointPrimary(), 'county', 'clarity-enr');
    const inventory = await context('TX', [TX_COUNTY], TX_REFS);
    const parse: ParseContext = {
      ...OAKLAND_PARSE,
      state: 'TX',
      offices: TX_OFFICES,
      elections: [],
    };
    const source = {
      id: 'clarity-enr' as const,
      resolver: 'inventory' as const,
      severalPerDate: true,
    };
    const placed = tallies.map((tally) => {
      const found = resolveResultContest(
        'TX',
        tally,
        '2022-03-01',
        'https://example.test/tx',
        parse,
        source,
        inventory,
      );
      return [
        tally.contestName,
        found?.kind ?? null,
        found?.party ?? null,
        found?.officeSlug ?? null,
      ];
    });
    expect(placed).toEqual([
      [
        'County Commissioner, Precinct No. 2',
        'primary',
        'republican',
        'tx-fixture-county-commissioner-precinct-2',
      ],
      ['County Judge', 'primary', 'republican', 'tx-fixture-county-judge'],
      ['County Judge', 'primary', 'democratic', 'tx-fixture-county-judge'],
      // A county site holds only its county's votes of a district's contest: never placed.
      ['State Representative, District 90', null, null, null],
    ]);
  });
});
