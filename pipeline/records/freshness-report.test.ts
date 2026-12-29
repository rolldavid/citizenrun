import { describe, expect, it } from 'vitest';
import { loadRecordsBodies } from '../lib/data-files-records.ts';
import { dataDir } from '../lib/paths.ts';
import { filingsRunContext } from '../testing/filings.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  CHAMBER_FRESHNESS_KEY,
  ChamberFreshnessReportSchema,
  buildChamberFreshnessReport,
  formatChamberFreshnessTable,
  snapshotsFromRollCalls,
  writeChamberFreshnessReport,
} from './freshness-report.ts';
import { detectChamberRollCallGaps } from './roll-call-gaps.ts';

describe('per-chamber freshness and lag report', () => {
  it('emits lastFloorDay, lastCallHeld, and lastCallShown per chamber in session and alerts at 1 day lag', () => {
    const ncGap = detectChamberRollCallGaps({
      state: 'NC',
      chamber: 'nc-house',
      sessionId: '2027',
      year: 2027,
      observedNumbers: [1, 2, 4],
    });
    const report = buildChamberFreshnessReport({
      today: '2027-01-20',
      generatedAt: '2027-01-20T12:00:00.000Z',
      gapsByChamber: new Map([['nc-house', ncGap]]),
      snapshots: [
        {
          chamber: 'nc-house',
          state: 'NC',
          inSession: true,
          lastFloorDay: '2027-01-19',
          lastCallHeld: '2027-01-19',
          lastCallShown: '2027-01-18',
          callsListed: 4,
          callsHeld: 3,
          callsShown: 2,
        },
        {
          chamber: 'nc-senate',
          state: 'NC',
          inSession: true,
          lastFloorDay: '2027-01-19',
          lastCallHeld: '2027-01-19',
          lastCallShown: '2027-01-19',
          callsListed: 5,
          callsHeld: 5,
          callsShown: 5,
        },
        {
          chamber: 'la-house',
          state: 'LA',
          inSession: false,
          lastFloorDay: null,
          lastCallHeld: null,
          lastCallShown: null,
          callsListed: null,
          callsHeld: 0,
          callsShown: 0,
        },
      ],
    });

    // Only chambers in session appear by default.
    expect(report.chambers.map((row) => row.chamber)).toEqual(['nc-house', 'nc-senate']);
    expect(report.alarm).toBe(true);
    expect(report.alertCount).toBe(1);

    const [house, senate] = report.chambers;
    if (house === undefined || senate === undefined) {
      throw new Error('expected two chamber rows');
    }
    expect(house).toMatchObject({
      chamber: 'nc-house',
      lastFloorDay: '2027-01-19',
      lastCallHeld: '2027-01-19',
      lastCallShown: '2027-01-18',
      callsListed: 4,
      callsHeld: 3,
      callsShown: 2,
      lagDays: 1,
      missingNumbers: [3],
      alert: true,
    });
    expect(house.alertReasons).toEqual([
      'lag_exceeds_threshold',
      'held_behind_listed',
      'shown_behind_held',
      'numbered_roll_call_gap',
    ]);

    expect(senate).toMatchObject({
      chamber: 'nc-senate',
      lastFloorDay: '2027-01-19',
      lastCallHeld: '2027-01-19',
      lastCallShown: '2027-01-19',
      lagDays: 0,
      alert: false,
      alertReasons: [],
    });

    const table = formatChamberFreshnessTable(report);
    expect(table).toContain(
      'nc-house | 2027-01-19 | 2027-01-19 | 2027-01-18 | 4 | 3 | 2 | 1d | ALERT(',
    );
    expect(table).toContain(
      'nc-senate | 2027-01-19 | 2027-01-19 | 2027-01-19 | 5 | 5 | 5 | 0d | ok',
    );
  });

  it('alerts when a past floor day has no roll call held and builds snapshots from bodies.yaml', async () => {
    const bodies = loadRecordsBodies(dataDir()) ?? [];
    const snapshots = snapshotsFromRollCalls({
      bodies,
      inSessionStates: new Set(['MD']),
      heldRollCalls: [{ body_key: 'md-house', vote_date: '2027-01-15' }],
      shownRollCalls: [{ body_key: 'md-house', vote_date: '2027-01-15' }],
      floorDaysByChamber: new Map([
        ['md-house', ['2027-01-15', '2027-01-18']],
        ['md-senate', ['2027-01-18']],
      ]),
    });

    const report = buildChamberFreshnessReport({
      today: '2027-01-19',
      generatedAt: '2027-01-19T12:00:00.000Z',
      snapshots,
    });
    expect(report.chambers.map((c) => c.chamber)).toEqual(['md-house', 'md-senate']);
    expect(report.chambers[0]?.alertReasons).toContain('floor_day_without_call');
    expect(report.chambers[1]?.alertReasons).toContain('floor_day_without_call');

    const bucket = createMemoryBucket();
    const ctx = filingsRunContext({ bucket, now: '2027-01-19T12:00:00.000Z' });
    await writeChamberFreshnessReport(ctx, report);
    const persisted = await bucket.getJson(CHAMBER_FRESHNESS_KEY, ChamberFreshnessReportSchema);
    expect(persisted?.chambers).toHaveLength(2);
    expect(persisted?.alarm).toBe(true);
  });
});
