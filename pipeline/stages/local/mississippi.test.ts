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

  it('places multi-seat constables, justice court judges, separate tax collectors, Harrison page-73 supervisors and Warren non-held commissioners, while holding over-cap justice courts', () => {
    const harrison: BJurisdiction = {
      source_key: 'census:168569',
      kind: 'county',
      name: 'Harrison County',
      state: 'MS',
      census_id: '168569',
      parent_key: 'state:MS',
      population: 211044,
      website: null,
      timezone: 'America/Chicago',
      budget_cents: null,
      budget_year: null,
      census_active: true,
      label_lng: -89.08,
      label_lat: 30.42,
      field_meta: {},
    };
    const bolivar: BJurisdiction = {
      ...harrison,
      source_key: 'census:168011',
      name: 'Bolivar County',
      census_id: '168011',
      population: 29370,
    };
    const warren: BJurisdiction = {
      ...harrison,
      source_key: 'census:168149',
      name: 'Warren County',
      census_id: '168149',
      population: 44722,
    };

    const mkRow = (
      county: string,
      page: number,
      officeTitle: string,
      seat: string | null,
      name: string,
    ): DirectoryHolder => {
      const parsed = msName(name);
      if (!parsed) throw new Error(`unexpected name ${name}`);
      return {
        directory: MS_DIRECTORY.key,
        unit_kind: 'county',
        unit_name: county,
        office_title: officeTitle,
        body_name: null,
        seat,
        name,
        first: parsed.first,
        last: parsed.last,
        middle: parsed.middle,
        suffix: parsed.suffix,
        role: null,
        source_url: `${MS_DIRECTORY.url}#page=${String(page)}`,
        quote: msQuote(county, officeTitle, seat, name),
        read_on: TODAY,
        as_of: MS_AS_OF,
        term_start: null,
        term_end: null,
        term_years: null,
        body_size: null,
        meeting_schedule: null,
        unit_site: null,
        body_page: null,
      };
    };

    const rows: DirectoryHolder[] = [
      // Harrison supervisors on page 73
      ...NAMES.map((name, i) =>
        mkRow('HARRISON COUNTY', 73, 'Supervisors', `District ${String(i + 1)}`, name),
      ),
      // Harrison Tax Collector on page 73
      mkRow('HARRISON COUNTY', 73, 'Tax Collector', null, 'Rowan Example'),
      // Harrison Constables (5) on page 72
      ...NAMES.map((name, i) =>
        mkRow('HARRISON COUNTY', 72, 'Constables', `District ${String(i + 1)}`, name),
      ),
      // Harrison Justice Court Judges (5, pop 211,044 -> cap 5 -> allowed) on page 72
      ...NAMES.map((name, i) =>
        mkRow('HARRISON COUNTY', 72, 'Justice Court Judges', `District ${String(i + 1)}`, name),
      ),
      // Bolivar Justice Court Judges (3, pop 29,370 -> cap 2 -> held by statutory cap!)
      ...NAMES.slice(0, 3).map((name, i) =>
        mkRow('BOLIVAR COUNTY', 54, 'Justice Court Judges', `District ${String(i + 1)}`, name),
      ),
      // Warren Election Commissioners Districts 2..5 (District 1 held for Nov 2026 special election)
      ...NAMES.slice(1).map((name, i) =>
        mkRow('WARREN COUNTY', 124, 'Election Commissioners', `District ${String(i + 2)}`, name),
      ),
    ];

    const refs: OfficeRefRow[] = [];
    const records = new Map<
      string,
      Pick<BOffice, 'title' | 'placeholder'> & Partial<Pick<BOffice, 'district_key'>>
    >();
    const addRef = (
      unit: BJurisdiction,
      fips: string,
      slug: string,
      title: string,
      templateKey: string,
      officeTypeId: string,
      districtKey: string,
      seats: number,
    ) => {
      refs.push({
        slug,
        identity: `${unit.source_key}|${templateKey}|${districtKey}`,
        origin: 's04-expand',
        template_key: templateKey,
        office_type_id: officeTypeId,
        jurisdiction_key: unit.source_key,
        jurisdiction_kind: 'county',
        district_key: districtKey,
        county_geoid: fips,
        party: null,
        party_selection: null,
        partisan: officeTypeId !== 'justice-of-the-peace',
        schedule: 'ms_county_general',
        track_set: 'ms_county_partisan',
        stagger: [],
        stagger_group: null,
        seats,
        body_size: null,
        term_years: 4,
        pay_annual_cents: null,
        pay_range: null,
        template_seats: seats,
        population: unit.population,
      });
      records.set(slug, { title, placeholder: false, district_key: districtKey });
    };

    for (let n = 1; n <= 5; n++) {
      addRef(
        harrison,
        '28047',
        `ms-harrison-county-board-of-supervisors-district-${String(n)}`,
        `Harrison County Board of Supervisors, District ${String(n)}`,
        'board-of-supervisors',
        'county-commission',
        `parent_fallback:${harrison.source_key}:district-${String(n)}`,
        1,
      );
      addRef(
        warren,
        '28149',
        `ms-warren-county-election-commissioner-district-${String(n)}`,
        `Warren County Election Commissioner, District ${String(n)}`,
        `election-commissioner-district-${String(n)}`,
        'county-clerk',
        'tiger:county:28149',
        1,
      );
    }
    addRef(
      harrison,
      '28047',
      'ms-harrison-county-tax-collector',
      'Harrison County Tax Collector',
      'tax-collector',
      'county-treasurer',
      'tiger:county:28047',
      1,
    );
    addRef(
      harrison,
      '28047',
      'ms-harrison-county-constable',
      'Harrison County Constable',
      'constables-5',
      'county-row-other',
      'tiger:county:28047',
      5,
    );
    addRef(
      harrison,
      '28047',
      'ms-harrison-county-justice-court-judge',
      'Harrison County Justice Court Judge',
      'justice-court-judge-5',
      'justice-of-the-peace',
      'tiger:county:28047',
      5,
    );
    addRef(
      bolivar,
      '28011',
      'ms-bolivar-county-justice-court-judge',
      'Bolivar County Justice Court Judge',
      'justice-court-judge-3',
      'justice-of-the-peace',
      'tiger:county:28011',
      3,
    );

    const placed = mississippiSeats({
      units: [harrison, bolivar, warren],
      rows,
      refs,
      records,
      today: TODAY,
    });
    const slugs = [...placed.values()].map((t) => t.slug);
    expect(slugs.filter((s) => s.includes('harrison-county-board-of-supervisors'))).toHaveLength(5);
    expect(slugs.filter((s) => s === 'ms-harrison-county-tax-collector')).toHaveLength(1);
    expect(slugs.filter((s) => s === 'ms-harrison-county-constable')).toHaveLength(5);
    expect(slugs.filter((s) => s === 'ms-harrison-county-justice-court-judge')).toHaveLength(5);
    expect(slugs.filter((s) => s === 'ms-bolivar-county-justice-court-judge')).toHaveLength(0);
    expect(slugs.filter((s) => s.includes('warren-county-election-commissioner'))).toHaveLength(4);
    expect(slugs).not.toContain('ms-warren-county-election-commissioner-district-1');
  });
});
