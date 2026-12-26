import type { BOffice } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { office, officeRef } from '../../bundle/testing/rows.ts';
import { LA_JUDGES } from '../../sources/state-local-rosters/la-judges.ts';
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

  it('holds Louisiana judges with ExpDate 12/31/2026 for 60 days on 2027-01-01 and replaces them cleanly once a winner row arrives', () => {
    const jdc19B = makeOffice(
      'la-jdc-19-b',
      'Judge, Nineteenth Judicial District Court, Division B',
      'trial-judge',
      1,
      'LA',
    );
    const jdc21 = makeOffice(
      'la-jdc-21',
      'Judge, Twenty-First Judicial District Court',
      'trial-judge',
      2,
      'LA',
    );
    const refs = [jdc19B.ref, jdc21.ref];
    const records = new Map<string, BOffice>([
      [jdc19B.record.slug, jdc19B.record],
      [jdc21.record.slug, jdc21.record],
    ]);

    const heldRead: RosterRead<StoredDirectories> = {
      state: 'LA',
      source: 'directories',
      read_on: '2026-12-30',
      read_at: '2026-12-30T12:00:00.000Z',
      payload: {
        outcomes: { [LA_JUDGES.key]: 'ok' },
        rows: [
          holderRow({
            directory: LA_JUDGES.key,
            unit_name: 'Louisiana',
            unit_kind: null,
            office_title: 'Judge, Nineteenth Judicial District Court, Division B',
            seat: 'Division B',
            name: 'Alex Hebert',
            first: 'Alex',
            middle: null,
            last: 'Hebert',
            term_end: '2026-12-31',
            source_url:
              'https://voterportal.sos.la.gov/ElectedOfficials/Office/Export?officeId=210_0',
            quote:
              'District Judge … 19th Judicial District Court, Division B … Alex Hebert … 12/31/2026',
            read_on: '2026-12-30',
          }),
          holderRow({
            directory: LA_JUDGES.key,
            unit_name: 'Louisiana',
            unit_kind: null,
            office_title: 'Judge, Twenty-First Judicial District Court',
            seat: 'Division A',
            name: 'Jordan Landry',
            first: 'Jordan',
            middle: null,
            last: 'Landry',
            term_end: '2026-12-31',
            source_url:
              'https://voterportal.sos.la.gov/ElectedOfficials/Office/Export?officeId=210_0',
            quote:
              'District Judge … 21st Judicial District Court, Division A … Jordan Landry … 12/31/2026',
            read_on: '2026-12-30',
          }),
          holderRow({
            directory: LA_JUDGES.key,
            unit_name: 'Louisiana',
            unit_kind: null,
            office_title: 'Judge, Twenty-First Judicial District Court',
            seat: 'Division B',
            name: 'Casey Boudreaux',
            first: 'Casey',
            middle: null,
            last: 'Boudreaux',
            term_end: '2026-12-31',
            source_url:
              'https://voterportal.sos.la.gov/ElectedOfficials/Office/Export?officeId=210_0',
            quote:
              'District Judge … 21st Judicial District Court, Division B … Casey Boudreaux … 12/31/2026',
            read_on: '2026-12-30',
          }),
        ],
      },
    };

    // On 2027-01-01: all three stay seated in 60-day hold with termEndedOn: '2026-12-31'.
    const jan1 = stateJudgeSeats({
      state: 'LA',
      read: heldRead,
      now: new Date('2027-01-01T18:00:00.000Z'),
      refs,
      records,
      blocked: new Set(),
    });
    expect(jan1).toHaveLength(3);
    expect(jan1.every((h) => h.termEndedOn === '2026-12-31')).toBe(true);

    // Once certified/unopposed winners arrive alongside held incumbents, winners replace them
    // cleanly without triggering over-seat failure!
    const withWinners: RosterRead<StoredDirectories> = {
      ...heldRead,
      read_on: '2027-01-02',
      read_at: '2027-01-02T12:00:00.000Z',
      payload: {
        outcomes: { [LA_JUDGES.key]: 'ok' },
        rows: [
          ...heldRead.payload.rows,
          holderRow({
            directory: LA_JUDGES.key,
            unit_name: 'Louisiana',
            unit_kind: null,
            office_title: 'Judge, Nineteenth Judicial District Court, Division B',
            seat: 'Division B',
            name: 'Morgan Arceneaux',
            first: 'Morgan',
            middle: null,
            last: 'Arceneaux',
            term_start: '2027-01-01',
            term_end: '2032-12-31',
            source_url:
              'https://s3-us-west-2.amazonaws.com/mediaresults.sos.la.gov/HumanReadableElectionResults/20261103/Election+Results+(11-03-2026).xlsx',
            quote:
              'Judge, Nineteenth Judicial District Court, Division B … Morgan Arceneaux … certified 2026-11-03',
            read_on: '2027-01-02',
          }),
          holderRow({
            directory: LA_JUDGES.key,
            unit_name: 'Louisiana',
            unit_kind: null,
            office_title: 'Judge, Twenty-First Judicial District Court',
            seat: 'Division A',
            name: 'Taylor Fontenot',
            first: 'Taylor',
            middle: null,
            last: 'Fontenot',
            term_start: '2027-01-01',
            term_end: '2032-12-31',
            source_url: 'https://voterportal.sos.la.gov/candidateinquiry#election=350',
            quote:
              'District Judge … 21st Judicial District Court, Division A … Taylor Fontenot … Outcome: Unopposed',
            read_on: '2027-01-02',
          }),
        ],
      },
    };
    const jan2 = stateJudgeSeats({
      state: 'LA',
      read: withWinners,
      now: new Date('2027-01-02T18:00:00.000Z'),
      refs,
      records,
      blocked: new Set(),
    });
    expect(jan2).toHaveLength(3);
    expect(jan2.map((h) => [h.officeKey, h.seatLabel, h.name, h.termEndedOn ?? null])).toEqual([
      ['la-jdc-19-b', 'Division B', 'Morgan Arceneaux', null],
      ['la-jdc-21', 'Division B', 'Casey Boudreaux', '2026-12-31'],
      ['la-jdc-21', 'Division A', 'Taylor Fontenot', null],
    ]);
  });
});
