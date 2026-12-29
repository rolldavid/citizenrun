import { describe, expect, it } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { SOLE_CANDIDATE_BALLOT_BASIS } from '../../sources/dated-papers.ts';
import { KS_BALLOT_NOTICES } from '../../sources/state-local-rosters/ks-ballot-notices.ts';
import {
  KS_CLEARWATER_CEMETERY,
  KS_CLEARWATER_CEMETERY_UNIT_KEY,
  KS_CLEARWATER_TERM_END,
  KS_CLEARWATER_TERM_START,
  KS_SEDGWICK_2026_RESULTS_URL,
} from '../../sources/state-local-rosters/ks-clearwater-cemetery.ts';
import {
  KS_CLERK_NEXT_TERM_END,
  KS_CLERK_NEXT_TERM_START,
} from '../../sources/state-local-rosters/ks-townships.ts';
import { countyKey, ksSeats } from './kansas.ts';
import type { DirectoryHolder } from './state.ts';

function ballotHolder(overrides: Partial<DirectoryHolder>): DirectoryHolder {
  return {
    directory: KS_BALLOT_NOTICES.key,
    unit_name: 'Number 8',
    unit_county: 'Morris',
    unit_kind: 'township',
    office_title: 'Clerk',
    body_name: null,
    seat: null,
    name: 'Anne Carr',
    first: 'Anne',
    middle: null,
    last: 'Carr',
    suffix: null,
    role: null,
    term_start: KS_CLERK_NEXT_TERM_START,
    term_end: KS_CLERK_NEXT_TERM_END,
    term_years: null,
    body_size: null,
    meeting_schedule: null,
    unit_site: null,
    body_page: null,
    source_url: 'https://kansaspublicnotices.com/KSLegals/2026/31138-2026-10-01_1001.pdf',
    quote: `Morris County Notice of General Election (2026-10-01) … Number 8 Township Clerk … Anne Carr … basis: ${SOLE_CANDIDATE_BALLOT_BASIS}`,
    read_on: '2027-01-11',
    as_of: '2026-10-01',
    ...overrides,
  };
}

describe('ksSeats placement for printed ballot clerks and Clearwater Cemetery District', () => {
  const num8Unit = jurisdiction('census:165377', {
    kind: 'township',
    name: 'Number 8 township',
    state: 'KS',
    census_active: true,
  });
  const num8Office = office('ks-morris-number-8-township-clerk', {
    title: 'Number 8 township Clerk',
    office_type_id: 'township-officer',
    district_key: 'tiger:cousub:2012751850',
    jurisdiction_key: num8Unit.source_key,
    seats: 1,
    body_size: 1,
  });
  const num8Ref = officeRef(num8Office.slug, {
    identity: `${num8Unit.source_key}|township-clerk|${num8Office.district_key}`,
    template_key: 'township-clerk',
    district_key: num8Office.district_key,
    county_geoid: '20127',
    office_type_id: 'township-officer',
    jurisdiction_key: num8Unit.source_key,
    jurisdiction_kind: 'township',
    seats: 1,
    body_size: 1,
    template_seats: 1,
  });

  const linnUnit = jurisdiction('census:105018', {
    kind: 'township',
    name: 'Linn township',
    state: 'KS',
    census_active: true,
  });
  const linnOffice = office('ks-washington-linn-township-clerk', {
    title: 'Linn township Clerk',
    office_type_id: 'township-officer',
    district_key: 'tiger:cousub:2020141450',
    jurisdiction_key: linnUnit.source_key,
    seats: 1,
    body_size: 1,
  });
  const linnRef = officeRef(linnOffice.slug, {
    identity: `${linnUnit.source_key}|township-clerk|${linnOffice.district_key}`,
    template_key: 'township-clerk',
    district_key: linnOffice.district_key,
    county_geoid: '20201',
    office_type_id: 'township-officer',
    jurisdiction_key: linnUnit.source_key,
    jurisdiction_kind: 'township',
    seats: 1,
    body_size: 1,
    template_seats: 1,
  });

  const almenaUnit = jurisdiction('census:127139', {
    kind: 'township',
    name: 'Almena-District 4 township',
    state: 'KS',
    census_active: true,
  });
  const almenaOffice = office('ks-norton-almena-district-4-township-clerk', {
    title: 'Almena-District 4 township Clerk',
    office_type_id: 'township-officer',
    district_key: 'tiger:cousub:2013701375',
    jurisdiction_key: almenaUnit.source_key,
    seats: 1,
    body_size: 1,
  });
  const almenaRef = officeRef(almenaOffice.slug, {
    identity: `${almenaUnit.source_key}|township-clerk|${almenaOffice.district_key}`,
    template_key: 'township-clerk',
    district_key: almenaOffice.district_key,
    county_geoid: '20137',
    office_type_id: 'township-officer',
    jurisdiction_key: almenaUnit.source_key,
    jurisdiction_kind: 'township',
    seats: 1,
    body_size: 1,
    template_seats: 1,
  });

  const clearwaterUnit = jurisdiction(KS_CLEARWATER_CEMETERY_UNIT_KEY, {
    kind: 'special_district',
    name: 'Clearwater Cemetery District',
    state: 'KS',
    census_active: true,
  });
  const clearwaterOffice = office('ks-clearwater-cemetery-district-at-large-trustee', {
    title: 'Clearwater Cemetery District At-Large Trustee',
    office_type_id: 'special-district-other',
    district_key: `county_approx:${KS_CLEARWATER_CEMETERY_UNIT_KEY}`,
    jurisdiction_key: clearwaterUnit.source_key,
    seats: 1,
    body_size: 3,
    term_years: 4,
    partisan: false,
  });
  const clearwaterRef = officeRef(clearwaterOffice.slug, {
    identity: `${clearwaterUnit.source_key}|clearwater-cemetery-district-trustee|${clearwaterOffice.district_key}`,
    template_key: 'clearwater-cemetery-district-trustee',
    district_key: clearwaterOffice.district_key,
    county_geoid: '20173',
    office_type_id: 'special-district-other',
    jurisdiction_key: clearwaterUnit.source_key,
    jurisdiction_kind: 'special_district',
    seats: 1,
    body_size: 3,
    template_seats: 1,
    term_years: 4,
    partisan: false,
    schedule: 'ks_district_clearwater_cemetery',
    track_set: 'ks_district_meeting',
  });

  const units = [num8Unit, linnUnit, almenaUnit, clearwaterUnit];
  const refs = [num8Ref, linnRef, almenaRef, clearwaterRef];
  const records = new Map([
    [num8Office.slug, num8Office],
    [linnOffice.slug, linnOffice],
    [almenaOffice.slug, almenaOffice],
    [clearwaterOffice.slug, clearwaterOffice],
  ]);

  it('normalizes numbered township county keys across Number 8, No. 8, #8, Eight, and 8', () => {
    expect(countyKey('20127', 'Number 8 township Clerk')).toBe('20127|number 8 township clerk');
    expect(countyKey('20127', 'No. 8 township Clerk')).toBe('20127|number 8 township clerk');
    expect(countyKey('20127', '#8 township Clerk')).toBe('20127|number 8 township clerk');
    expect(countyKey('20127', 'Eight township Clerk')).toBe('20127|number 8 township clerk');
    expect(countyKey('20127', '8 township Clerk')).toBe('20127|number 8 township clerk');
  });

  it('places Number 8 and Almena-District 4 clerks on Jan 11, leaves Linn (Washington) empty, and holds before handover', () => {
    const num8Row = ballotHolder({});
    const almenaRow = ballotHolder({
      unit_name: 'Almena',
      unit_county: 'Norton',
      name: 'Janette Callaway',
      first: 'Janette',
      last: 'Callaway',
      source_url: 'https://kansaspublicnotices.com/KSLegals/2026/30886-2026-09-30_1009.pdf',
      quote: `Norton County Notice of General Election (2026-09-30) … Almena Township Clerk … Janette Callaway … basis: ${SOLE_CANDIDATE_BALLOT_BASIS}`,
      as_of: '2026-09-30',
    });
    const linnRow = ballotHolder({
      unit_name: 'Linn',
      unit_county: 'Washington',
      name: 'Jim Kolle',
      first: 'Jim',
      last: 'Kolle',
      source_url: 'https://kansaspublicnotices.com/KSLegals/2026/31762-2026-10-01_1002.pdf',
      quote: `Washington County Notice of General Election (2026-10-01) … Linn Township Clerk … Jim Kolle … basis: ${SOLE_CANDIDATE_BALLOT_BASIS}`,
      as_of: '2026-10-01',
    });

    // Before Jan 11 handover: ZERO placements.
    const before = ksSeats({
      rows: [
        { ...num8Row, read_on: '2027-01-10' },
        { ...almenaRow, read_on: '2027-01-10' },
      ],
      units,
      refs,
      records,
      today: '2027-01-10',
    });
    expect(before.size).toBe(0);

    // On Jan 11 handover: Number 8 and Almena place; Linn (Washington) stays empty!
    const placed = ksSeats({
      rows: [num8Row, almenaRow, linnRow],
      units,
      refs,
      records,
      today: '2027-01-11',
    });
    expect(placed.get(num8Row)).toEqual({
      unit: num8Unit.source_key,
      slug: num8Office.slug,
      termEnd: KS_CLERK_NEXT_TERM_END,
    });
    expect(placed.get(almenaRow)).toEqual({
      unit: almenaUnit.source_key,
      slug: almenaOffice.slug,
      termEnd: KS_CLERK_NEXT_TERM_END,
    });
    expect(placed.has(linnRow)).toBe(false);
    expect(placed.size).toBe(2);
  });

  it('places Clearwater Cemetery District at-large trustee on Jan 11 and holds before handover', () => {
    const cwRow: DirectoryHolder = {
      directory: KS_CLEARWATER_CEMETERY.key,
      unit_name: 'Clearwater Cemetery District',
      unit_county: 'Sedgwick',
      unit_kind: 'special_district',
      office_title: 'At-Large Trustee',
      body_name: null,
      seat: null,
      name: 'Dalton Chambers',
      first: 'Dalton',
      middle: null,
      last: 'Chambers',
      suffix: null,
      role: null,
      term_start: KS_CLEARWATER_TERM_START,
      term_end: KS_CLEARWATER_TERM_END,
      term_years: 4,
      body_size: 3,
      meeting_schedule: null,
      unit_site: null,
      body_page: null,
      source_url: KS_SEDGWICK_2026_RESULTS_URL,
      quote:
        'Sedgwick County Official Results (2026-11-16) … Cemetery Board of Trustee Clearwater Cemetery … Dalton Chambers (198 exact, 205 combined of 306 write-in votes) … L. 2026, ch. 23, § 1(b)',
      read_on: '2027-01-11',
      as_of: '2026-11-16',
    };

    expect(
      ksSeats({
        rows: [{ ...cwRow, read_on: '2027-01-10' }],
        units,
        refs,
        records,
        today: '2027-01-10',
      }).size,
    ).toBe(0);

    const placed = ksSeats({
      rows: [cwRow],
      units,
      refs,
      records,
      today: '2027-01-11',
    });
    expect(placed.get(cwRow)).toEqual({
      unit: clearwaterUnit.source_key,
      slug: clearwaterOffice.slug,
      termEnd: KS_CLEARWATER_TERM_END,
    });
  });
});
