import { BJurisdictionSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { loadLegistarDiscovery } from '../../lib/data-files-local.ts';
import {
  directoryHolderOf,
  eligibleLocalClients,
  mergeRosterHolders,
  placeDirectoryRows,
} from '../../stages/s09-local.ts';
import { nycCouncilTermsUrl } from './nyc-council-terms.ts';
import { NYC_COUNCIL } from './nyc-council.ts';
import { directoryRow, holderName } from './types.ts';

const day = '2026-12-18';
const city = BJurisdictionSchema.parse({
  name: 'New York city',
  kind: 'city',
  state: 'NY',
  source_key: 'census:194805',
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
const office = {
  slug: 'fixture-office',
  jurisdictionKey: city.source_key,
  officeTypeId: 'city-council',
  seats: 1,
  label: null,
};
const record = {
  title: city.name + ' Council Member, District 4',
  district_key: 'ward:3651000:district-4',
  placeholder: false,
};
const term = {
  termEnd: '2029-12-31',
  sourceUrl: nycCouncilTermsUrl(day),
  quote: 'Alex Example … 4 … 2026-01-01 … 2029-12-31',
};
function sample() {
  const value = directoryHolderOf(
    directoryRow({
      directory: NYC_COUNCIL.key,
      unit: { name: city.name, kind: 'city', state: 'NY', county: null },
      officeTitle: 'Council Member',
      seat: 'District 4',
      holder: holderName('Alex Example'),
      party: 'democratic',
      sourceUrl: NYC_COUNCIL.url,
      quote: '4 … Alex Example … Democrat',
      readOn: day,
    }),
  );
  if (!value) throw Error('Invalid directory fixture');
  return { ...value, council_term: term };
}
function place(rows = [sample()], rec = record) {
  return placeDirectoryRows({
    rows,
    today: day,
    checkedAt: day + 'T12:00:00.000Z',
    offices: [office],
    units: [city],
    records: new Map([[office.slug, rec]]),
    outcomes: { [NYC_COUNCIL.key]: 'ok' },
  }).holdings;
}
describe('New York city independently sourced council evidence', () => {
  it('links one seat with separate party and term citations without claiming a first day', () => {
    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: place(),
      seats: new Map([[office.slug, 1]]),
      derived: [],
    });
    expect(merged.people).toMatchObject([
      { party: 'democratic', field_meta: { party: { source_url: NYC_COUNCIL.url } } },
    ]);
    expect(merged.officeholders).toMatchObject([
      {
        office_key: office.slug,
        since: null,
        term_end: term.termEnd,
        field_meta: { term_end: { source_url: term.sourceUrl } },
      },
    ]);
  });
  it('declines duplicates, future rows and mismatched map or title while retaining older reads', () => {
    expect(place([sample(), sample()])).toHaveLength(0);
    expect(place([{ ...sample(), read_on: '2026-12-10' }])).toHaveLength(1);
    expect(place([{ ...sample(), read_on: '2026-12-21' }])).toHaveLength(0);
    expect(place([sample()], { ...record, district_key: 'ward:3651000:district-14' })).toHaveLength(
      0,
    );
    expect(place([sample()], { ...record, title: record.title + '0' })).toHaveLength(0);
  });
  it('keeps the member when term evidence names a different district or has expired', () => {
    for (const t of [
      { ...term, quote: term.quote.replace(' 4 ', ' 14 ') },
      { ...term, termEnd: '2025-12-31', quote: term.quote.replace('2029', '2025') },
    ]) {
      expect(place([{ ...sample(), council_term: t }])).toMatchObject([
        { termEnd: null, termEndProof: null },
      ]);
    }
  });
  it('opts in only the exact credentialed jurisdiction', async () => {
    const d = await loadLegistarDiscovery();
    expect(eligibleLocalClients(d, 'NY', false).some((x) => x.client === 'nyc')).toBe(false);
    expect(
      eligibleLocalClients(d, 'NY', true)
        .filter((x) => x.answer !== 'ok')
        .map((x) => x.client),
    ).toEqual(['nyc']);
    expect(eligibleLocalClients(d, 'NJ', true)).toEqual(eligibleLocalClients(d, 'NJ', false));
  });
});
