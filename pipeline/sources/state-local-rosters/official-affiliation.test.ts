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
      { ...row, as_of: '2026-01-04' },
      { ...row, as_of: '2026-12-21' },
      { ...row, office_title: 'Appointed Mayor' },
      { ...row, source_url: manual },
    ]) {
      expect(csv(changed)).toBeNull();
    }
  });

  it('retains Pennsylvania DCED parties edited in the current cycle past 365 days and rejects prior-cycle rows', () => {
    const checkDay = '2027-03-01';
    const checkAt = checkDay + 'T12:00:00.000Z';
    const csvRow = { ...sample('PA'), as_of: '2026-01-20', read_on: checkDay };
    // Edited in January 2026 (first Monday of 2026 cycle is 2026-01-05): retained on 2027-03-01 and 2027-12-20.
    expect(verifiedOfficialParty(csvRow, 'PA', checkDay, checkAt, 7)).toBe('republican');
    expect(
      verifiedOfficialParty(
        { ...csvRow, read_on: '2027-12-20' },
        'PA',
        '2027-12-20',
        '2027-12-20T12:00:00.000Z',
        7,
      ),
    ).toBe('republican');
    // Boundary: edited on the exact first Monday of the cycle (2026-01-05) passes; day before fails.
    expect(
      verifiedOfficialParty({ ...csvRow, as_of: '2026-01-05' }, 'PA', checkDay, checkAt, 7),
    ).toBe('republican');
    expect(
      verifiedOfficialParty({ ...csvRow, as_of: '2026-01-04' }, 'PA', checkDay, checkAt, 7),
    ).toBeNull();
    expect(
      verifiedOfficialParty({ ...csvRow, as_of: '2025-12-31' }, 'PA', checkDay, checkAt, 7),
    ).toBeNull();
    // Once the next municipal cycle starts in January 2028, 2026 edits are rejected.
    expect(
      verifiedOfficialParty(
        {
          ...csvRow,
          read_on: '2028-01-10',
          term_end: '2030',
          quote: csvRow.quote.replace('2028', '2030'),
        },
        'PA',
        '2028-01-10',
        '2028-01-10T12:00:00.000Z',
        7,
      ),
    ).toBeNull();
    // Statewide workbook row edited in January 2026 also retains its party past 365 days in 2027.
    const wbQuote =
      'ALPHA … 010015 … SAMPLE TWP … Second Class Townships … 20 … Tax Collector … Alex Example … Republican … 2030 … 2026-01-20';
    const wbRow = directoryHolderOf(
      directoryRow({
        directory: PA_DCED_OFFICIALS.key,
        unit: { name: 'SAMPLE', kind: 'township', state: 'PA', county: 'ALPHA' },
        officeTitle: 'Tax Collector',
        holder: holderName('Alex Example'),
        party: 'Republican',
        termEnd: '2030',
        asOf: '2026-01-20',
        sourceUrl: PA_DCED_OFFICIALS.url,
        quote: wbQuote,
        readOn: checkDay,
      }),
    );
    if (!wbRow) throw new Error('expected wbRow');
    expect(verifiedOfficialParty(wbRow, 'PA', checkDay, checkAt, 7)).toBe('republican');
    // Still within its own 2026-2030 running term on 2028-01-10; rejected once expired in 2030.
    expect(
      verifiedOfficialParty(
        { ...wbRow, read_on: '2028-01-10' },
        'PA',
        '2028-01-10',
        '2028-01-10T12:00:00.000Z',
        7,
      ),
    ).toBe('republican');
    expect(
      verifiedOfficialParty(
        { ...wbRow, read_on: '2030-01-10' },
        'PA',
        '2030-01-10',
        '2030-01-10T12:00:00.000Z',
        7,
      ),
    ).toBeNull();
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

  it('preserves verified party labels on fresh carried snapshots during transient fetch errors while blocking stale or nonpartisan rows', () => {
    const carriedDay = '2026-12-21';
    const carriedAt = carriedDay + 'T12:00:00.000Z';
    const staleDay = '2027-01-12';
    const staleAt = staleDay + 'T12:00:00.000Z';

    // PA DCED statewide workbook row read on 2026-12-20, carried on 2026-12-21 after transient fetch_error.
    const paCounty = BJurisdictionSchema.parse({
      name: 'Alpha County',
      kind: 'county',
      state: 'PA',
      source_key: 'county:42001',
      census_id: null,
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
    const paTownship = BJurisdictionSchema.parse({
      name: 'Sample township',
      kind: 'township',
      state: 'PA',
      source_key: 'census:420011',
      census_id: '420011',
      parent_key: paCounty.source_key,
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
    const paTaxOffice = {
      slug: 'pa-sample-township-tax-collector',
      jurisdictionKey: paTownship.source_key,
      officeTypeId: 'township-officer',
      seats: 1,
      label: null,
    };
    const paCountyRef = {
      identity: 'pa-alpha-county-commissioners',
      slug: 'pa-alpha-county-commissioners',
      origin: 's04-expand' as const,
      template_key: 'county-commissioners',
      office_type_id: 'county-commission',
      jurisdiction_key: paCounty.source_key,
      jurisdiction_kind: 'county' as const,
      district_key: 'tiger:county:42001',
      county_geoid: '42001',
      party: null,
      party_selection: null,
      partisan: true,
      schedule: null,
      track_set: null,
      stagger: [],
      stagger_group: null,
      seats: 3,
      body_size: 3,
      term_years: 4,
      pay_annual_cents: null,
      pay_range: null,
      template_seats: 3,
      population: null,
    };
    const paTaxRef = {
      identity: paTaxOffice.slug,
      slug: paTaxOffice.slug,
      origin: 's04-expand' as const,
      template_key: 'tax-collector',
      office_type_id: 'township-officer',
      jurisdiction_key: paTownship.source_key,
      jurisdiction_kind: 'township' as const,
      district_key: 'tiger:cousub:4200110000',
      county_geoid: '42001',
      party: null,
      party_selection: null,
      partisan: true,
      schedule: null,
      track_set: null,
      stagger: [],
      stagger_group: null,
      seats: 1,
      body_size: null,
      term_years: 4,
      pay_annual_cents: null,
      pay_range: null,
      template_seats: 1,
      population: null,
    };
    const paTaxRecord: {
      title: string;
      placeholder: boolean;
      partisan: boolean | null;
      district_key: string;
    } = {
      title: 'Sample township Tax Collector',
      placeholder: false,
      partisan: true,
      district_key: paTaxRef.district_key,
    };
    const paRow = directoryHolderOf(
      directoryRow({
        directory: PA_DCED_OFFICIALS.key,
        unit: { name: 'SAMPLE', kind: 'township', state: 'PA', county: 'ALPHA' },
        officeTitle: 'Tax Collector',
        holder: holderName('Alex Example'),
        party: 'Republican',
        termEnd: '2030',
        asOf: '2026-01-20',
        sourceUrl: PA_DCED_OFFICIALS.url,
        quote:
          'ALPHA … 010015 … SAMPLE TWP … Second Class Townships … 20 … Tax Collector … Alex Example … Republican … 2030 … 2026-01-20',
        readOn: day,
      }),
    );
    if (paRow === null) throw new Error('expected paRow');
    const paCarried = placeDirectoryRows({
      rows: [paRow],
      units: [paCounty, paTownship],
      offices: [paTaxOffice],
      refs: [paCountyRef, paTaxRef],
      records: new Map([[paTaxOffice.slug, paTaxRecord]]),
      today: carriedDay,
      checkedAt: carriedAt,
      outcomes: { [PA_DCED_OFFICIALS.key]: 'fetch_error' },
      retainedChecks: { [PA_DCED_OFFICIALS.key]: checkedAt },
    });
    expect(paCarried.holdings).toHaveLength(1);
    expect(paCarried.holdings[0]?.carried).toBe(true);
    expect(paCarried.holdings[0]?.rosterParty).toBe('republican');

    // Nonpartisan office stays withheld even on fresh carried rows.
    const paNonpartisan = placeDirectoryRows({
      rows: [paRow],
      units: [paCounty, paTownship],
      offices: [paTaxOffice],
      refs: [paCountyRef, paTaxRef],
      records: new Map([[paTaxOffice.slug, { ...paTaxRecord, partisan: false }]]),
      today: carriedDay,
      checkedAt: carriedAt,
      outcomes: { [PA_DCED_OFFICIALS.key]: 'fetch_error' },
      retainedChecks: { [PA_DCED_OFFICIALS.key]: checkedAt },
    });
    expect(paNonpartisan.holdings).toHaveLength(1);
    expect(paNonpartisan.holdings[0]?.rosterParty).toBeUndefined();

    // Stale carried PA DCED snapshot (> 21 days old) withholds party.
    const paStale = placeDirectoryRows({
      rows: [paRow],
      units: [paCounty, paTownship],
      offices: [paTaxOffice],
      refs: [paCountyRef, paTaxRef],
      records: new Map([[paTaxOffice.slug, paTaxRecord]]),
      today: staleDay,
      checkedAt: staleAt,
      outcomes: { [PA_DCED_OFFICIALS.key]: 'fetch_error' },
      retainedChecks: { [PA_DCED_OFFICIALS.key]: checkedAt },
    });
    expect(paStale.holdings[0]?.rosterParty).toBeUndefined();

    // Public-party directory (MO SOS county officials) keeps party on fresh carried snapshot,
    // withholds on nonpartisan offices and stale carried copies (> 21 days).
    const moCounty = BJurisdictionSchema.parse({
      name: 'Sample County',
      kind: 'county',
      state: 'MO',
      source_key: 'county:29001',
      census_id: null,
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
    const moSheriffOffice = {
      slug: 'mo-sample-county-sheriff',
      jurisdictionKey: moCounty.source_key,
      officeTypeId: 'sheriff',
      seats: 1,
      label: null,
    };
    const moSheriffRecord: { title: string; placeholder: boolean; partisan: boolean | null } = {
      title: 'Sample County Sheriff',
      placeholder: false,
      partisan: true,
    };
    const moRow = directoryHolderOf(
      directoryRow({
        directory: 'mo-sos-county-officials',
        unit: { name: 'Sample County', kind: 'county', state: 'MO', county: 'Sample County' },
        officeTitle: 'Sheriff',
        holder: holderName('Jordan Sample'),
        party: 'R',
        sourceUrl: 'https://www.sos.mo.gov/cmsimages/bluebook/2025-2026/8_Counties.pdf#page=1',
        quote: 'Sample County Sheriff, Jordan Sample (R)',
        readOn: day,
      }),
    );
    if (moRow === null) throw new Error('expected moRow');
    const moCarried = placeDirectoryRows({
      rows: [moRow],
      units: [moCounty],
      offices: [moSheriffOffice],
      records: new Map([[moSheriffOffice.slug, moSheriffRecord]]),
      today: carriedDay,
      checkedAt: carriedAt,
      outcomes: { 'mo-sos-county-officials': 'fetch_error' },
      retainedChecks: { 'mo-sos-county-officials': checkedAt },
    });
    expect(moCarried.holdings).toHaveLength(1);
    expect(moCarried.holdings[0]?.carried).toBe(true);
    expect(moCarried.holdings[0]?.rosterParty).toBe('republican');

    const moNonpartisan = placeDirectoryRows({
      rows: [moRow],
      units: [moCounty],
      offices: [moSheriffOffice],
      records: new Map([[moSheriffOffice.slug, { ...moSheriffRecord, partisan: false }]]),
      today: carriedDay,
      checkedAt: carriedAt,
      outcomes: { 'mo-sos-county-officials': 'fetch_error' },
      retainedChecks: { 'mo-sos-county-officials': checkedAt },
    });
    expect(moNonpartisan.holdings).toHaveLength(1);
    expect(moNonpartisan.holdings[0]?.rosterParty).toBeUndefined();

    const moStale = placeDirectoryRows({
      rows: [moRow],
      units: [moCounty],
      offices: [moSheriffOffice],
      records: new Map([[moSheriffOffice.slug, moSheriffRecord]]),
      today: staleDay,
      checkedAt: staleAt,
      outcomes: { 'mo-sos-county-officials': 'fetch_error' },
      retainedChecks: { 'mo-sos-county-officials': checkedAt },
    });
    expect(moStale.holdings[0]?.rosterParty).toBeUndefined();

    // CT SOTS Register carried snapshot also keeps verified party on partisan local offices.
    const ctCity = BJurisdictionSchema.parse({
      name: 'Sample city',
      kind: 'city',
      state: 'CT',
      source_key: 'census:090011',
      census_id: '090011',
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
    const ctMayorOffice = {
      slug: 'ct-sample-city-mayor',
      jurisdictionKey: ctCity.source_key,
      officeTypeId: 'mayor',
      seats: 1,
      label: null,
    };
    const ctMayorRecord: { title: string; placeholder: boolean; partisan: boolean | null } = {
      title: 'Sample city Mayor',
      placeholder: false,
      partisan: true,
    };
    const ctRow = directoryHolderOf(
      directoryRow({
        directory: 'ct-sots-register',
        unit: { name: 'Sample city', kind: 'city', state: 'CT', county: null },
        officeTitle: 'Mayor',
        holder: holderName('Morgan Sample'),
        party: 'Democratic',
        sourceUrl: 'https://portal.ct.gov/sots/register-and-manual/town-directory',
        quote: 'Mayor: Morgan Sample (D)',
        readOn: day,
      }),
    );
    if (ctRow === null) throw new Error('expected ctRow');
    const ctCarried = placeDirectoryRows({
      rows: [ctRow],
      units: [ctCity],
      offices: [ctMayorOffice],
      records: new Map([[ctMayorOffice.slug, ctMayorRecord]]),
      today: carriedDay,
      checkedAt: carriedAt,
      outcomes: { 'ct-sots-register': 'fetch_error' },
      retainedChecks: { 'ct-sots-register': checkedAt },
    });
    expect(ctCarried.holdings).toHaveLength(1);
    expect(ctCarried.holdings[0]?.carried).toBe(true);
    expect(ctCarried.holdings[0]?.rosterParty).toBe('democratic');
  });
});
