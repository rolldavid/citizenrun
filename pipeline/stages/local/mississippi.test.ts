import type { BJurisdiction, BOffice } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { MS_AS_OF, MS_DIRECTORY, msName, msQuote } from '../../sources/state-local-rosters/ms.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { mississippiSeats } from './mississippi.ts';
import type { DirectoryHolder } from './state.ts';

const COUNTY = 'DESOTO COUNTY';
const FIPS = '28033';
const UNIT_KEY = 'census:168033';
const PAGE = 49 + (Number(FIPS) - 28001) / 2;
const TODAY = '2026-12-25';

const NAMES = [
  'Alice Fixture',
  'Bob Sample',
  'Carol Example',
  'David Placeholder',
  'Eve Mock',
] as const;

function buildBoard(districtFor: (n: number) => string) {
  const unit: BJurisdiction = {
    source_key: UNIT_KEY,
    kind: 'county',
    name: 'DeSoto County',
    state: 'MS',
    census_id: '168033',
    parent_key: 'state:MS',
    population: 185314,
    website: null,
    timezone: 'America/Chicago',
    budget_cents: null,
    budget_year: null,
    census_active: true,
    label_lng: -89.99,
    label_lat: 34.87,
    field_meta: {},
  };
  const rows: DirectoryHolder[] = [];
  const refs: OfficeRefRow[] = [];
  const records = new Map<
    string,
    Pick<BOffice, 'title' | 'placeholder'> & Partial<Pick<BOffice, 'district_key'>>
  >();
  NAMES.forEach((name, idx) => {
    const n = idx + 1;
    const seat = `District ${String(n)}`;
    const parsed = msName(name);
    if (!parsed) throw new Error(`unexpected name ${name}`);
    const districtKey = districtFor(n);
    const slug = `ms-desoto-county-board-of-supervisors-district-${String(n)}`;
    const title = `DeSoto County Board of Supervisors, ${seat}`;
    rows.push({
      directory: MS_DIRECTORY.key,
      unit_kind: 'county',
      unit_name: COUNTY,
      office_title: 'Supervisors',
      body_name: null,
      seat,
      name,
      first: parsed.first,
      last: parsed.last,
      middle: parsed.middle,
      suffix: parsed.suffix,
      role: null,
      source_url: `${MS_DIRECTORY.url}#page=${String(PAGE)}`,
      quote: msQuote(COUNTY, 'Supervisors', seat, name),
      read_on: TODAY,
      as_of: MS_AS_OF,
      term_start: null,
      term_end: null,
      term_years: null,
      body_size: null,
      meeting_schedule: null,
      unit_site: null,
      body_page: null,
    });
    refs.push({
      slug,
      identity: `${UNIT_KEY}|board-of-supervisors|${districtKey}`,
      origin: 's04-expand',
      template_key: 'board-of-supervisors',
      office_type_id: 'county-commission',
      jurisdiction_key: UNIT_KEY,
      jurisdiction_kind: 'county',
      district_key: districtKey,
      county_geoid: FIPS,
      party: null,
      party_selection: null,
      partisan: true,
      schedule: 'ms_county_odd',
      track_set: 'ms_partisan',
      stagger: [],
      stagger_group: null,
      seats: 1,
      body_size: 5,
      term_years: 4,
      pay_annual_cents: null,
      pay_range: null,
      template_seats: 1,
      population: 185314,
    });
    records.set(slug, { title, placeholder: false, district_key: districtKey });
  });
  return { units: [unit], rows, refs, records };
}

describe('mississippiSeats', () => {
  it('places all five supervisors when offices sit on parent_fallback district keys', () => {
    const board = buildBoard((n) => `parent_fallback:${UNIT_KEY}:district-${String(n)}`);
    const placed = mississippiSeats({ ...board, today: TODAY });
    expect(placed.size).toBe(5);
    expect([...placed.values()].map((target) => target.slug)).toEqual([
      'ms-desoto-county-board-of-supervisors-district-1',
      'ms-desoto-county-board-of-supervisors-district-2',
      'ms-desoto-county-board-of-supervisors-district-3',
      'ms-desoto-county-board-of-supervisors-district-4',
      'ms-desoto-county-board-of-supervisors-district-5',
    ]);
  });

  it('places all five supervisors when offices move to exact ward district keys', () => {
    const board = buildBoard((n) => `ward:${FIPS}:district-${String(n)}`);
    const placed = mississippiSeats({ ...board, today: TODAY });
    expect(placed.size).toBe(5);
    expect([...placed.values()].map((target) => target.slug)).toEqual([
      'ms-desoto-county-board-of-supervisors-district-1',
      'ms-desoto-county-board-of-supervisors-district-2',
      'ms-desoto-county-board-of-supervisors-district-3',
      'ms-desoto-county-board-of-supervisors-district-4',
      'ms-desoto-county-board-of-supervisors-district-5',
    ]);
  });

  it('rejects ward district keys belonging to a different county GEOID', () => {
    const board = buildBoard((n) => `ward:28001:district-${String(n)}`);
    const placed = mississippiSeats({ ...board, today: TODAY });
    expect(placed.size).toBe(0);
  });

  it('keeps Lee County supervisors and Harrison County offices held without seating unverified rows', () => {
    for (const [countyUpper, countyName, fips, unitKey, page] of [
      ['LEE COUNTY', 'Lee County', '28081', 'census:168081', 90],
      ['HARRISON COUNTY', 'Harrison County', '28047', 'census:168047', 72],
    ] as const) {
      const board = buildBoard((n) => `ward:${fips}:district-${String(n)}`);
      const units = board.units.map((u) => ({ ...u, source_key: unitKey, name: countyName }));
      const rows = board.rows.map((r) => ({
        ...r,
        unit_name: countyUpper,
        source_url: `${MS_DIRECTORY.url}#page=${String(page)}`,
        quote: msQuote(countyUpper, 'Supervisors', r.seat, r.name ?? ''),
      }));
      const refs = board.refs.map((r) => ({
        ...r,
        jurisdiction_key: unitKey,
        county_geoid: fips,
      }));
      const records = new Map(
        [...board.records.entries()].map(([slug, rec]) => [
          slug,
          { ...rec, title: rec.title.replace('DeSoto County', countyName) },
        ]),
      );
      expect(mississippiSeats({ units, rows, refs, records, today: TODAY }).size).toBe(0);
    }
  });
});
