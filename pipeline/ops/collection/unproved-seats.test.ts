import { describe, expect, it } from 'vitest';
import {
  DEFAULT_UNPROVED_THRESHOLD_DAYS,
  daysBetween,
  evaluateUnprovedSeats,
  unprovedSeatLines,
} from './unproved-seats.ts';
import type { MonitoredSeat } from './unproved-seats.ts';

describe('evaluateUnprovedSeats', () => {
  it('flags seats unproved more than 30 days after term start while respecting grace windows and planned stops', () => {
    const seats: MonitoredSeat[] = [
      // Term started Jan 1, today is Feb 5 (35 days elapsed), proof is stale Dec 20 -> ALARM
      {
        officeKey: 'la-council-1',
        state: 'LA',
        officeType: 'city-council',
        seatCount: 12,
        linkedSeats: 12,
        provedSeats: 4,
        termStart: '2027-01-01',
        latestProofDate: '2026-12-20',
      },
      // Term started Jan 1, today is Feb 5, no holders and no vacancy notice -> ALARM
      {
        officeKey: 'oh-trustee-1',
        state: 'OH',
        officeType: 'township-trustee',
        seatCount: 3,
        linkedSeats: 0,
        provedSeats: 0,
        termStart: '2027-01-01',
        latestProofDate: null,
      },
      // Term started Jan 1, fully proved on Jan 15 -> OK
      {
        officeKey: 'wa-mayor-1',
        state: 'WA',
        officeType: 'mayor',
        seatCount: 1,
        linkedSeats: 1,
        provedSeats: 1,
        termStart: '2027-01-01',
        latestProofDate: '2027-01-15',
      },
      // Term started Jan 15, today is Feb 5 (21 days elapsed <= 30) -> IN GRACE WINDOW
      {
        officeKey: 'mi-board-1',
        state: 'MI',
        officeType: 'county-commissioner',
        seatCount: 13,
        linkedSeats: 13,
        provedSeats: 0,
        termStart: '2027-01-15',
        latestProofDate: '2026-12-10',
      },
      // Term started Jan 1, planned reader stop -> EXCLUDED FROM ALARMS
      {
        officeKey: 'il-clerk-1',
        state: 'IL',
        officeType: 'county-clerk',
        seatCount: 1,
        linkedSeats: 1,
        provedSeats: 0,
        termStart: '2027-01-01',
        latestProofDate: '2026-12-15',
        plannedReaderStop: true,
      },
      // Future term start (March 1) -> NOT YET MONITORED
      {
        officeKey: 'mo-coll-1',
        state: 'MO',
        officeType: 'county-collector',
        seatCount: 1,
        linkedSeats: 1,
        provedSeats: 0,
        termStart: '2027-03-01',
        latestProofDate: '2026-12-15',
      },
    ];

    expect(daysBetween('2027-01-01', '2027-02-05')).toBe(35);
    const report = evaluateUnprovedSeats(seats, '2027-02-05');

    expect(report.thresholdDays).toBe(DEFAULT_UNPROVED_THRESHOLD_DAYS);
    expect(report.totals).toEqual({
      monitoredOffices: 5,
      monitoredSeats: 30,
      provedSeats: 5,
      inGraceWindowSeats: 13,
      plannedStopSeats: 1,
      unprovedSeats: 11,
      alarmOffices: 2,
    });
    expect(report.alarms).toEqual([
      {
        officeKey: 'la-council-1',
        state: 'LA',
        officeType: 'city-council',
        termStart: '2027-01-01',
        daysSinceStart: 35,
        seatCount: 12,
        unprovedSeats: 8,
        latestProofDate: '2026-12-20',
        reason: 'stale_pre_start_proof',
      },
      {
        officeKey: 'oh-trustee-1',
        state: 'OH',
        officeType: 'township-trustee',
        termStart: '2027-01-01',
        daysSinceStart: 35,
        seatCount: 3,
        unprovedSeats: 3,
        latestProofDate: null,
        reason: 'unproved_empty_seats',
      },
    ]);

    const markdown = unprovedSeatLines(report).join('\n');
    expect(markdown).toContain('Unproved alarms: 11 seats across 2 offices.');
    expect(markdown).toContain('| LA | 8 | 1 | 4 | 12 |');
    expect(markdown).toContain('| OH | 3 | 1 | 0 | 3 |');
  });

  it('treats confirmed post-start vacancy notices as proved seats', () => {
    const report = evaluateUnprovedSeats(
      [
        {
          officeKey: 'co-board-1',
          state: 'CO',
          officeType: 'special-district-board',
          seatCount: 5,
          linkedSeats: 4,
          provedSeats: 4,
          termStart: '2027-01-01',
          latestProofDate: '2027-01-20',
          vacancyProofDate: '2027-01-22',
        },
      ],
      '2027-02-15',
    );
    expect(report.totals.unprovedSeats).toBe(0);
    expect(report.totals.provedSeats).toBe(5);
    expect(report.alarms).toEqual([]);
  });

  it('counts boards without a known term start date apart and never guesses them', () => {
    const report = evaluateUnprovedSeats([], '2027-02-15', {
      unknownTermStartOffices: 42,
      unknownTermStartSeats: 180,
    });
    expect(report.totals.unknownTermStartOffices).toBe(42);
    expect(report.totals.unknownTermStartSeats).toBe(180);
    expect(report.totals.unprovedSeats).toBe(0);
    const markdown = unprovedSeatLines(report).join('\n');
    expect(markdown).toContain(
      'Counted apart without a known term start date: 180 seats across 42 offices',
    );
  });
});
