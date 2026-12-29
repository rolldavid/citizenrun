import { describe, expect, it } from 'vitest';
import {
  FL_SWCD_REVIEWS_AS_OF,
  FL_SWCD_REVIEW_CATALOG,
  corroborateFlSoilLead,
  flSwcdSeatSchedule,
  flSwcdTermStartDate,
  parseFlSoilReviewTable,
  toFlSoilScheduleDirectoryRows,
} from './fl-soil-reviews.ts';

describe('Florida Soil and Water Conservation District performance review reader', () => {
  it('tracks the 24 no-source boards totaling 120 seats', () => {
    const openBoards = FL_SWCD_REVIEW_CATALOG.filter((b) => b.lacksCurrentSource);
    expect(openBoards).toHaveLength(24);
    expect(openBoards.reduce((sum, b) => sum + b.seats, 0)).toBe(120);
  });

  it('assigns exact statutory election cycles and term handover dates for seats 1-5', () => {
    expect(flSwcdSeatSchedule(1).electionYears).toEqual([2026, 2030]);
    expect(flSwcdSeatSchedule(2).electionYears).toEqual([2024, 2028]);
    expect(flSwcdSeatSchedule(3).electionYears).toEqual([2026, 2030]);
    expect(flSwcdSeatSchedule(4).electionYears).toEqual([2024, 2028]);
    expect(flSwcdSeatSchedule(5).electionYears).toEqual([2026, 2030]);

    // Appointed Seat 3 stands at the next general election (2024) as well as its regular cycle
    const apptSeat3 = flSwcdSeatSchedule(3, { appointed: true, reviewYear: 2024 });
    expect(apptSeat3.appointedNextGeneralYear).toBe(2024);
    expect(apptSeat3.electionYears).toEqual([2024, 2026, 2030]);

    // First Tuesday after first Monday in January (s. 582.18(1)(c), F.S.)
    expect(flSwcdTermStartDate(2024)).toBe('2025-01-07');
    expect(flSwcdTermStartDate(2026)).toBe('2027-01-05');
    expect(flSwcdTermStartDate(2028)).toBe('2029-01-02');
  });

  it('parses Table Figure 2 latest holders, vacancies, appointments, and Escambia-style initials legend', () => {
    const tableText = [
      'Figure 2: Supervisor History by Seat',
      'Seat 1: Arthur Grant (2018-2022) -> Brenda Hayes (2022-Present)',
      'Seat 2: Carl Meyer -> Dana Brooks (Appointed)',
      'Seat 3: E.F.',
      'Seat 4: Vacant',
      'Seat 5: U.Z.',
      'Legend: E.F. = Evan Foster',
      'Source: District Board of Supervisors meeting minutes',
    ].join('\n');

    const parsed = parseFlSoilReviewTable(tableText, { district: 'Escambia' });
    expect(parsed.leads).toHaveLength(5);
    expect(parsed.sourceLine).toBe('District Board of Supervisors meeting minutes');

    const [s1, s2, s3, s4, s5] = parsed.leads;
    // Seat 1: takes ONLY latest holder (Brenda Hayes), dated April 2024, lead only
    expect(s1?.holder?.full).toBe('Brenda Hayes');
    expect(s1?.asOf).toBe(FL_SWCD_REVIEWS_AS_OF);
    expect(s1?.isLead).toBe(true);
    expect(s1?.publishedAsHolder).toBe(false);
    expect(s1?.electionYears).toEqual([2026, 2030]);

    // Seat 2: appointed flag captured, latest holder Dana Brooks
    expect(s2?.holder?.full).toBe('Dana Brooks');
    expect(s2?.appointed).toBe(true);
    expect(s2?.electionYears).toEqual([2024, 2028]);

    // Seat 3: initials resolved via legend
    expect(s3?.holder?.full).toBe('Evan Foster');
    expect(s3?.unresolvedInitials).toBeNull();

    // Seat 4: explicit vacancy
    expect(s4?.vacant).toBe(true);
    expect(s4?.holder).toBeNull();

    // Seat 5: unresolved initials withheld cleanly
    expect(s5?.holder).toBeNull();
    expect(s5?.unresolvedInitials).toBe('U.Z.');
  });

  it('never publishes a review lead as sitting without a newer paper and enforces odd-seat handover', () => {
    const parsed = parseFlSoilReviewTable('Seat 1: Nora Vance\nSeat 2: Owen Mercer\n', {
      district: 'Wakulla',
    });
    const [seat1, seat2] = parsed.leads;
    if (seat1 === undefined || seat2 === undefined) {
      throw new Error('Expected two parsed seat leads');
    }

    // Without a newer record: strictly lead-only, never published as holder
    const uncorroborated = corroborateFlSoilLead(seat2, null, '2026-12-29');
    expect(uncorroborated.publishedAsHolder).toBe(false);
    expect(uncorroborated.holder).toBeNull();
    expect(uncorroborated.reason).toBe('lead_only_uncorroborated');

    // Corroborated by a November 2024 certified election winner for Seat 2 -> published!
    const seat2Winner = corroborateFlSoilLead(
      seat2,
      {
        district: 'Wakulla',
        seat: 2,
        holderName: 'Owen Mercer',
        recordDate: '2024-11-18',
        kind: 'election_winner',
        sourceUrl: 'https://wakulla.example.invalid/results-2024',
      },
      '2026-12-29',
    );
    expect(seat2Winner.publishedAsHolder).toBe(true);
    expect(seat2Winner.holder?.full).toBe('Owen Mercer');
    expect(seat2Winner.reason).toBe('corroborated_winner');

    // Seat 1 corroborated in 2025 is valid in Dec 2026, but expires at the Jan 2027 handover
    const preHandover = corroborateFlSoilLead(
      seat1,
      {
        district: 'Wakulla',
        seat: 1,
        holderName: 'Nora Vance',
        recordDate: '2025-03-10',
        kind: 'official_roster',
        sourceUrl: 'https://wakulla.example.invalid/roster-2025',
      },
      '2026-12-29',
    );
    expect(preHandover.publishedAsHolder).toBe(true);

    const postHandover = corroborateFlSoilLead(
      seat1,
      {
        district: 'Wakulla',
        seat: 1,
        holderName: 'Nora Vance',
        recordDate: '2025-03-10',
        kind: 'official_roster',
        sourceUrl: 'https://wakulla.example.invalid/roster-2025',
      },
      flSwcdTermStartDate(2026),
    );
    expect(postHandover.publishedAsHolder).toBe(false);
    expect(postHandover.reason).toBe('lead_expired_after_term_handover');

    // Directory rows omit uncorroborated holders while carrying exact per-seat schedules
    const rows = toFlSoilScheduleDirectoryRows(parsed, {
      sourceUrl: 'https://oppaga.fl.gov/Documents/Reports/swcd-wakulla.pdf',
      readOn: '2026-12-29',
      corroborated: [seat2Winner],
    });
    expect(rows).toHaveLength(2);
    expect(rows[0]?.holder).toBeNull();
    expect(rows[0]?.electionYears).toEqual([2026, 2030]);
    expect(rows[1]?.holder?.full).toBe('Owen Mercer');
    expect(rows[1]?.electionYears).toEqual([2024, 2028]);
  });
});
