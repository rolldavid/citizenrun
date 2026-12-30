import { BJurisdictionSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { DirectoryHolder } from '../../stages/local/state.ts';
import {
  directoryHolderOf,
  mergeRosterHolders,
  placeDirectoryRows,
} from '../../stages/s09-local.ts';
import {
  isPartyCommitteeDirectory,
  isPublicPartyReader,
  verifiedOfficialParty,
} from './official-affiliation.ts';
import { SOURCE_IDS as AZ_PC_SOURCE_IDS } from './az-precinct-committeemen.ts';
import { MD_MANUAL } from './md.ts';
import { PA_DCED_OFFICIALS } from './pa.ts';
import { directoryRow, holderName } from './types.ts';

const day = '2026-12-20';
const checkedAt = day + 'T12:00:00.000Z';
const office = {
  slug: 'fictional-office',
  jurisdictionKey: 'census:194805',
  officeTypeId: 'mayor',
  seats: 1,
  label: null,
};
const record: { title: string; placeholder: boolean; partisan: boolean | null } = {
  title: 'Sample city Mayor',
  placeholder: false,
  partisan: true,
};
const manual = 'https://msa.maryland.gov/msa/mdmanual/37mun/sample/html/sample.html';
function sample(
  state: 'PA' | 'MD' = 'MD',
  party = state === 'MD' ? 'D' : 'Republican',
): DirectoryHolder {
  const md = state === 'MD';
  const row = directoryHolderOf(
    directoryRow({
      directory: md ? MD_MANUAL.key : PA_DCED_OFFICIALS.key,
      unit: { name: 'SAMPLE', kind: 'city', state, county: null },
      officeTitle: md ? 'Mayor' : 'Mayor / Executive',
      holder: holderName('Alex Example'),
      party,
      selection: md ? 'elected' : null,
      termEnd: '2028',
      asOf: md ? null : '2026-01-20',
      sourceUrl: md ? manual : PA_DCED_OFFICIALS.url,
      quote: md
        ? 'Alex Example (' + party + '), Mayor, 2028'
        : 'SAMPLE CITY, Cities, Mayor / Executive, Alex Example, ' + party + ', 2028',
      readOn: day,
    }),
  );
  if (!row) throw Error('Invalid sample');
  return row;
}
function place(
  rows: DirectoryHolder[],
  options: {
    state?: string;
    today?: string;
    at?: string;
    result?: string;
    rec?: typeof record;
  } = {},
) {
  const state = options.state ?? 'MD';
  const unit = BJurisdictionSchema.parse({
    name: 'Sample city',
    kind: 'city',
    state,
    source_key: office.jurisdictionKey,
    census_id: '194805',
    parent_key: null,
    population: null,
    website: null,
    timezone: null,
    budget_cents: null,
    budget_year: null,
    census_active: true,
    label_lng: null,
    label_lat: null,
    field_meta: {},
  });
  return placeDirectoryRows({
    rows,
    units: [unit],
    offices: [office],
    records: new Map([[office.slug, options.rec ?? record]]),
    today: options.today ?? day,
    checkedAt: options.at ?? checkedAt,
    outcomes: Object.fromEntries(rows.map((row) => [row.directory, options.result ?? 'ok'])),
  }).holdings;
}

describe('party of a local official in a serving roster', () => {
  it('retains the exact citation on the new person, including earlier Maryland reads', () => {
    const { roster_party, ...saved } = sample();
    expect(roster_party).toBe('democratic');
    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: place([saved]),
      seats: new Map([[office.slug, 1]]),
      derived: [],
    });
    expect(merged.people).toMatchObject([
      {
        party: 'democratic',
        field_meta: { party: { source_url: manual, quote: saved.quote, checked_at: checkedAt } },
      },
    ]);
    expect(place([sample('MD', 'R')])[0]?.rosterParty).toBe('republican');
  });
  it('requires a unique party marker directly after the exact member name', () => {
    for (const row of [
      sample('MD', 'I'),
      { ...sample(), quote: 'Other Example (D), Mayor, 2028' },
      { ...sample(), quote: 'Alex Example (D), Other Example (R)' },
      { ...sample(), quote: 'Alex Example (D), Mayor, 2026' },
      { ...sample(), quote: 'Alex Example (D), Mayor-elect, 2028' },
      { ...sample(), roster_party: 'republican' as const },
    ]) {
      expect(place([row]).map((h) => h.rosterParty)).toEqual([undefined]);
    }
    for (const pair of [
      [sample(), sample('MD', 'R')],
      [sample('MD', 'R'), sample()],
    ])
      expect(place(pair).map((h) => h.rosterParty)).toEqual([undefined, undefined]);
  });
  it('withholds uncertain affiliations without removing a holder', () => {
    const row = sample();
    for (const options of [
      { state: 'PA' },
      { today: '2027-01-11' },
      { at: '2026-12-21T00:00:00.000Z' },
      { result: 'unknown' },
      { rec: { ...record, partisan: false } },
      { rec: { ...record, placeholder: true } },
    ])
      expect(place([row], options).map((h) => h.rosterParty)).toEqual([undefined]);
    for (const change of [
      { term_end: '2026-12' },
      { term_end: null },
      { term_end: '2027-13' },
      { source_url: manual + '.invalid' },
      { read_on: '2026-12-21' },
      { directory: 'unverified' },
    ])
      expect(place([{ ...row, ...change }]).map((h) => h.rosterParty)).toEqual([undefined]);

    // Year-only term end is rejected once the year has passed, and accepted during that year.
    expect(verifiedOfficialParty({ ...row, term_end: '2025' }, 'MD', day, checkedAt, 7)).toBeNull();
    expect(
      verifiedOfficialParty(
        { ...row, term_end: '2026', quote: 'Alex Example (D), Mayor, 2026' },
        'MD',
        day,
        checkedAt,
        7,
      ),
    ).toBe('democratic');

    // Accepts "Name, (D)" and "Name, Esq. (R)" forms and year-only term ends during that year.
    expect(place([{ ...row, quote: 'Alex Example, (D), Mayor, 2028' }])[0]?.rosterParty).toBe(
      'democratic',
    );
    expect(
      place([{ ...sample('MD', 'R'), quote: 'Alex Example, Esq. (R), Mayor, 2028' }])[0]
        ?.rosterParty,
    ).toBe('republican');
    expect(
      place([{ ...row, term_end: '2026', quote: 'Alex Example (D), Mayor, 2026' }])[0]?.rosterParty,
    ).toBe('democratic');
  });
  it('checks both the dated DCED affiliation column and the row with the same unit and title', () => {
    const csv = (r: DirectoryHolder) => verifiedOfficialParty(r, 'PA', day, checkedAt, 7);
    const row = sample('PA');
    expect(csv(row)).toBe('republican');
    expect(csv(sample('PA', 'Democrat'))).toBe('democratic');
    // County CSV alone cannot clear statewide jurisdiction and board checks.
    expect(place([row], { state: 'PA' })).toEqual([]);
    const undated = { ...row };
    delete undated.as_of;
    const unlabelled = { ...row };
    delete unlabelled.roster_party;
    for (const changed of [
      sample('PA', 'Other'),
      undated,
      unlabelled,
      { ...row, quote: row.quote.replace('Cities', 'Counties') },
      { ...row, quote: row.quote.replace('Republican', 'Democrat') },
      { ...row, as_of: '2024-02-20' },
      { ...row, as_of: '2026-12-21' },
      { ...row, office_title: 'Appointed Mayor' },
      { ...row, source_url: manual },
    ]) {
      expect(csv(changed)).toBeNull();
    }
  });

  it('passes public-office directory parties through the unified gate and blocks nonpartisan offices', () => {
    const laRow = directoryHolderOf(
      directoryRow({
        directory: 'la-sos-municipal-mayors',
        unit: { name: 'Sample city', kind: 'city', state: 'LA', county: null },
        officeTitle: 'Mayor',
        holder: holderName('Jordan Example'),
        party: 'No Party',
        sourceUrl: 'https://voterportal.sos.la.gov/ElectedOfficials/Office/Export?officeId=300_0',
        quote: 'Sample city Mayor, Jordan Example, No Party',
        readOn: day,
      }),
    );
    expect(laRow?.roster_party).toBe('independent');
    if (laRow === null) throw new Error('expected laRow');
    const keptNullLaw = place([laRow], {
      state: 'LA',
      rec: { ...record, partisan: null },
    });
    expect(keptNullLaw[0]?.rosterParty).toBe('independent');

    const blockedNonpartisan = place([laRow], {
      state: 'LA',
      rec: { ...record, partisan: false },
    });
    expect(blockedNonpartisan[0]?.rosterParty).toBeUndefined();

    // Printed party from any public-office reader (not only the allowlist) passes the gate.
    const ilRow = directoryHolderOf(
      directoryRow({
        directory: 'il-sbe-officials',
        unit: { name: 'Sample city', kind: 'city', state: 'IL', county: null },
        officeTitle: 'Mayor',
        holder: holderName('Morgan Example'),
        party: 'Democratic',
        sourceUrl: 'https://www.elections.il.gov/officials.pdf',
        quote: 'Sample city Mayor, Morgan Example, Democratic',
        readOn: day,
      }),
    );
    expect(ilRow?.roster_party).toBe('democratic');
    if (ilRow === null) throw new Error('expected ilRow');
    expect(
      place([ilRow], { state: 'IL', rec: { ...record, partisan: true } })[0]?.rosterParty,
    ).toBe('democratic');
    expect(
      place([ilRow], { state: 'IL', rec: { ...record, partisan: false } })[0]?.rosterParty,
    ).toBeUndefined();
  });

  it('fills an empty party on confirmation, upgrades matching second sources, and records conflicts', () => {
    const firstHolding = {
      kind: 'directory' as const,
      directory: 'oh-sheriffs',
      officeKey: office.slug,
      name: 'Taylor Example',
      first: 'Taylor',
      middle: null,
      last: 'Example',
      suffix: null,
      seatLabel: null,
      since: null,
      termEnd: null,
      website: null,
      proof: {
        source_url: 'https://buckeyesheriffs.org/directory',
        quote: 'Taylor Example',
        confidence: 'medium' as const,
        checked_at: checkedAt,
      },
      sinceProof: null,
      termEndProof: null,
    };
    const confirmingHolding = {
      ...firstHolding,
      directory: 'oh-ccao-county-officials',
      rosterParty: 'republican',
      proof: {
        source_url: 'https://www.ccao.org/roster.pdf',
        quote: 'Taylor Example (R)',
        confidence: 'medium' as const,
        checked_at: checkedAt,
      },
    };
    const thirdDisagreeing = {
      ...firstHolding,
      directory: 'oh-other',
      rosterParty: 'democratic',
      proof: {
        source_url: 'https://example.ohio.gov/roster',
        quote: 'Taylor Example (D)',
        confidence: 'medium' as const,
        checked_at: checkedAt,
      },
    };
    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: [firstHolding, confirmingHolding, thirdDisagreeing],
      seats: new Map([[office.slug, 1]]),
      derived: [],
    });
    expect(merged.people).toMatchObject([
      {
        party: 'republican',
        field_meta: {
          party: {
            source_url: 'https://www.ccao.org/roster.pdf',
            quote: 'Taylor Example (R)',
            conflict: [{ value: 'democratic', source_url: 'https://example.ohio.gov/roster' }],
          },
        },
      },
    ]);
    expect(merged.partyConflicts).toHaveLength(1);
    expect(merged.counts['roster_party_filled']).toBe(1);
    expect(merged.counts['roster_party_conflict']).toBe(1);
  });

  it('excludes party committee readers from isPublicPartyReader', () => {
    for (const reader of [
      'ct-town-committee-certificates',
      'ct-town-site-party-committees',
      'ct-town-committees',
      'ct-republican-town-committee-chairs',
      'ct-democratic-town-committee-chairs',
      'ma-democratic-local-committee-chairs',
      'ma-republican-local-committee-chairs',
      'ma-republican-state-committee',
      'ma-democratic-state-committee',
      'ma-boston-democratic-ward-committees',
      'ma-boston-republican-ward-committees',
      'ma-cambridge-democratic-ward-committees',
      'nj-somerset-board-democratic-committee',
      'nj-somerset-board-republican-committee',
      'pa-state-committee',
    ]) {
      expect(isPublicPartyReader(reader), reader).toBe(false);
    }
    expect(isPublicPartyReader('ct-sots-town-clerks')).toBe(true);
  });

  it('excludes Arizona party precinct committeemen readers from isPublicPartyReader', () => {
    for (const key of AZ_PC_SOURCE_IDS) {
      expect(isPublicPartyReader(key), key).toBe(false);
    }
  });

  it('excludes all political party committee readers from isPublicPartyReader while keeping public-office readers allowed', () => {
    for (const partyReader of [
      'mt-silver-bow-precinct-committee',
      'mo-st-charles-republican-committee',
      'mo-st-charles-democratic-committee',
      'ca-contra-costa-civera-central-committee',
      'ca-san-joaquin-civera-central-committee',
      'ca-sonoma-civera-central-committee',
      'ca-marin-civera-central-committee',
      'ca-yolo-civera-central-committee',
      'ks-ikelab-precinct-committee',
      'ks-shawnee-precinct-committee',
      'ks-douglas-precinct-committee',
      'ks-lyon-precinct-committee',
      'ks-democratic-county-chairs',
      'tx-denton-republican-precinct-chairs',
      'tx-williamson-democratic-precinct-chairs',
      'wa-king-elected-pcos',
      'la-sos-dpec',
      'la-sos-rpec',
      'mt-democratic-county-officers',
    ]) {
      expect(isPartyCommitteeDirectory(partyReader), partyReader).toBe(true);
      expect(isPublicPartyReader(partyReader), partyReader).toBe(false);
    }
    for (const publicReader of [
      'la-sos-municipal-mayors',
      'oh-ccao-county-officials',
      'mo-sos-county-officials',
      'il-sbe-officials',
      'nyc-council',
    ]) {
      expect(isPartyCommitteeDirectory(publicReader), publicReader).toBe(false);
      expect(isPublicPartyReader(publicReader), publicReader).toBe(true);
    }
  });
});
