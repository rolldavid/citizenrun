import type { BOffice } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { office, officeRef } from '../../bundle/testing/rows.ts';
import { WI_JUDGES } from '../../sources/state-local-rosters/wi-judges.ts';
import { WY_JUDGES } from '../../sources/state-local-rosters/wy-judges.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { stateJudgeSeats } from './state-judges.ts';
import type { DirectoryHolder, RosterRead, StoredDirectories } from './state.ts';

function makeOffice(
  slug: string,
  title: string,
  officeType: 'state-appellate-judge' | 'trial-judge',
  seats: number,
  state = 'WI',
): { readonly ref: OfficeRefRow; readonly record: BOffice } {
  const record = office(slug, {
    title,
    office_type_id: officeType,
    jurisdiction_key: `state:${state}`,
    district_key: `state:${state}`,
    seats,
    term_years: 6,
    partisan: false,
  });
  const ref = officeRef(record.slug, {
    template_key: slug,
    office_type_id: officeType,
    jurisdiction_key: record.jurisdiction_key,
    district_key: record.district_key,
    seats,
    template_seats: seats,
    term_years: 6,
    partisan: false,
  });
  return { ref, record };
}

function holderRow(overrides: Partial<DirectoryHolder>): DirectoryHolder {
  return {
    directory: WI_JUDGES.key,
    unit_name: 'Adams County',
    unit_kind: 'county',
    office_title: 'Circuit Court Judge, Adams County',
    body_name: 'Wisconsin Circuit Court',
    seat: 'Branch 1',
    name: 'Alex M. Rivera',
    first: 'Alex',
    middle: 'M.',
    last: 'Rivera',
    suffix: null,
    role: null,
    term_start: null,
    term_end: null,
    term_years: null,
    body_size: null,
    meeting_schedule: null,
    unit_site: null,
    body_page: null,
    source_url: 'https://www.wicourts.gov/contact/Circuit_Courts.html',
    quote: 'Adams County | Hon. Alex M. Rivera | Branch 1',
    read_on: '2026-12-22',
    ...overrides,
  };
}

describe('stateJudgeSeats', () => {
  it('places sitting judges on matching judicial offices and deduplicates multi-county repeats', () => {
    const adams = makeOffice(
      'wi-adams-circuit',
      'Circuit Court Judge, Adams County',
      'trial-judge',
      2,
    );
    const joint = makeOffice(
      'wi-shawano-menominee',
      'Circuit Court Judge, Menominee and Shawano Counties',
      'trial-judge',
      1,
    );
    const refs = [adams.ref, joint.ref];
    const records = new Map<string, BOffice>([
      [adams.record.slug, adams.record],
      [joint.record.slug, joint.record],
    ]);
    const read: RosterRead<StoredDirectories> = {
      state: 'WI',
      source: 'directories',
      read_on: '2026-12-22',
      read_at: '2026-12-22T12:00:00.000Z',
      payload: {
        outcomes: { [WI_JUDGES.key]: 'ok' },
        rows: [
          holderRow({ name: 'Alex M. Rivera', first: 'Alex', last: 'Rivera', seat: 'Branch 1' }),
          holderRow({
            name: 'Jordan K. Mercer',
            first: 'Jordan',
            last: 'Mercer',
            seat: 'Branch 2',
          }),
          // Two-county repeat of the same judge on the same joint circuit office.
          holderRow({
            unit_name: 'Menominee County',
            office_title: 'Circuit Court Judge, Menominee and Shawano Counties',
            name: 'Morgan Patel',
            first: 'Morgan',
            last: 'Patel',
            seat: 'Branch 1',
          }),
          holderRow({
            unit_name: 'Shawano County',
            office_title: 'Circuit Court Judge, Menominee and Shawano Counties',
            name: 'Morgan Patel',
            first: 'Morgan',
            last: 'Patel',
            seat: 'Branch 1',
          }),
        ],
      },
    };

    const placed = stateJudgeSeats({
      state: 'WI',
      read,
      now: new Date('2026-12-22T18:00:00.000Z'),
      refs,
      records,
      blocked: new Set(),
    });
    expect(placed).toHaveLength(3);
    expect(placed.map((h) => [h.officeKey, h.name, h.seatLabel])).toEqual([
      [adams.record.slug, 'Alex M. Rivera', 'Branch 1'],
      [adams.record.slug, 'Jordan K. Mercer', 'Branch 2'],
      [joint.record.slug, 'Morgan Patel', 'Branch 1'],
    ]);
  });

  it('fails closed when observed judges exceed seats, conflicts exist, or office is blocked/stale', () => {
    const overflow = makeOffice('wi-overflow', 'Overflow Court', 'trial-judge', 1);
    const conflictA = makeOffice('wi-conflict-a', 'Conflict Court A', 'trial-judge', 2);
    const conflictB = makeOffice('wi-conflict-b', 'Conflict Court B', 'trial-judge', 2);
    const blocked = makeOffice('wi-blocked', 'Blocked Court', 'trial-judge', 1);
    const refs = [overflow.ref, conflictA.ref, conflictB.ref, blocked.ref];
    const records = new Map<string, BOffice>([
      [overflow.record.slug, overflow.record],
      [conflictA.record.slug, conflictA.record],
      [conflictB.record.slug, conflictB.record],
      [blocked.record.slug, blocked.record],
    ]);
    const read: RosterRead<StoredDirectories> = {
      state: 'WI',
      source: 'directories',
      read_on: '2026-12-22',
      read_at: '2026-12-22T12:00:00.000Z',
      payload: {
        outcomes: { [WI_JUDGES.key]: 'ok' },
        rows: [
          holderRow({
            office_title: 'Overflow Court',
            name: 'Alex Rivera',
            first: 'Alex',
            last: 'Rivera',
          }),
          holderRow({
            office_title: 'Overflow Court',
            name: 'Jordan Mercer',
            first: 'Jordan',
            last: 'Mercer',
          }),
          holderRow({
            office_title: 'Conflict Court A',
            name: 'Casey Brooks',
            first: 'Casey',
            last: 'Brooks',
          }),
          holderRow({
            office_title: 'Conflict Court B',
            name: 'Casey Brooks',
            first: 'Casey',
            last: 'Brooks',
          }),
          holderRow({
            office_title: 'Blocked Court',
            name: 'Taylor Nguyen',
            first: 'Taylor',
            last: 'Nguyen',
          }),
        ],
      },
    };

    const placed = stateJudgeSeats({
      state: 'WI',
      read,
      now: new Date('2026-12-22T18:00:00.000Z'),
      refs,
      records,
      blocked: new Set([blocked.record.slug]),
    });
    expect(placed).toEqual([]);

    // Read older than 7 days stays preserved with its original check timestamp until replaced.
    const carriedAge = stateJudgeSeats({
      state: 'WI',
      read: {
        ...read,
        payload: {
          outcomes: { [WI_JUDGES.key]: 'ok' },
          rows: [
            holderRow({
              office_title: 'Overflow Court',
              name: 'Alex Rivera',
              first: 'Alex',
              last: 'Rivera',
            }),
          ],
        },
      },
      now: new Date('2027-01-05T18:00:00.000Z'),
      refs,
      records,
      blocked: new Set(),
    });
    expect(carriedAge).toHaveLength(1);
    expect(carriedAge[0]?.proof.checked_at).toBe('2026-12-22T12:00:00.000Z');
  });

  it('propagates only strict ISO termEnd dates and drops partial, malformed, or expired dates safely', () => {
    const wy = makeOffice(
      'wy-dist-1',
      'Judge of the District Court, First Judicial District',
      'trial-judge',
      4,
      'WY',
    );
    const read: RosterRead<StoredDirectories> = {
      state: 'WY',
      source: 'directories',
      read_on: '2026-12-22',
      read_at: '2026-12-22T12:00:00.000Z',
      payload: {
        outcomes: { [WY_JUDGES.key]: 'ok' },
        rows: [
          holderRow({
            directory: WY_JUDGES.key,
            unit_name: 'Wyoming',
            unit_kind: null,
            office_title: 'Judge of the District Court, First Judicial District',
            name: 'Riley Bennett',
            first: 'Riley',
            last: 'Bennett',
            seat: null,
            term_end: '2029-01',
            source_url:
              'https://www.wyocourts.gov/court/district-court-1st-judicial-district-laramie-county/',
            quote:
              'First Judicial District Court | Honorable Riley Bennett | Term Expires: January 2029',
          }),
          holderRow({
            directory: WY_JUDGES.key,
            unit_name: 'Wyoming',
            unit_kind: null,
            office_title: 'Judge of the District Court, First Judicial District',
            name: 'Morgan Patel',
            first: 'Morgan',
            last: 'Patel',
            seat: null,
            term_end: '2029-01-04',
            source_url:
              'https://www.wyocourts.gov/court/district-court-1st-judicial-district-laramie-county/',
            quote:
              'First Judicial District Court | Honorable Morgan Patel | Term Expires: January 4, 2029',
          }),
          holderRow({
            directory: WY_JUDGES.key,
            unit_name: 'Wyoming',
            unit_kind: null,
            office_title: 'Judge of the District Court, First Judicial District',
            name: 'Taylor Nguyen',
            first: 'Taylor',
            last: 'Nguyen',
            seat: null,
            term_end: '2028',
            source_url:
              'https://www.wyocourts.gov/court/district-court-1st-judicial-district-laramie-county/',
            quote: 'First Judicial District Court | Honorable Taylor Nguyen | Term Expires: 2028',
          }),
          holderRow({
            directory: WY_JUDGES.key,
            unit_name: 'Wyoming',
            unit_kind: null,
            office_title: 'Judge of the District Court, First Judicial District',
            name: 'Jordan Expired',
            first: 'Jordan',
            last: 'Expired',
            seat: null,
            term_end: '2025-12',
            source_url:
              'https://www.wyocourts.gov/court/district-court-1st-judicial-district-laramie-county/',
            quote:
              'First Judicial District Court | Honorable Jordan Expired | Term Expires: December 2025',
          }),
        ],
      },
    };
    const placed = stateJudgeSeats({
      state: 'WY',
      read,
      now: new Date('2026-12-22T18:00:00.000Z'),
      refs: [wy.ref],
      records: new Map([[wy.record.slug, wy.record]]),
      blocked: new Set(),
    });
    expect(placed).toHaveLength(3);
    const byName = new Map(placed.map((h) => [h.name, h]));
    expect(byName.get('Riley Bennett')?.termEnd).toBeNull();
    expect(byName.get('Riley Bennett')?.termEndProof).toBeNull();
    expect(byName.get('Taylor Nguyen')?.termEnd).toBeNull();
    expect(byName.get('Taylor Nguyen')?.termEndProof).toBeNull();
    expect(byName.get('Morgan Patel')?.termEnd).toBe('2029-01-04');
    expect(byName.get('Morgan Patel')?.termEndProof?.source_url).toBe(
      'https://www.wyocourts.gov/court/district-court-1st-judicial-district-laramie-county/',
    );
    expect(byName.has('Jordan Expired')).toBe(false);
  });
});
