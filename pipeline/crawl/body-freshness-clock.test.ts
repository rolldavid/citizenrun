import { describe, expect, it } from 'vitest';
import {
  FORCED_REREAD_CUTOFF_DATE,
  POST_SEAT_CHANGE_OFFSETS_DAYS,
  ROUTINE_SEMIANNUAL_DAYS,
  computeNextBodyReadOn,
  evaluateBoardPageAlarms,
  evaluateBodyReadSchedule,
} from './body-freshness-clock.ts';
import { diffPageNames } from './name-diff.ts';

describe('computeNextBodyReadOn & evaluateBodyReadSchedule', () => {
  it('forces an immediate post-handover re-read for MN, MI, OK, NJ, CO when lastCheckedOn < 2027-01-05', () => {
    for (const state of ['MN', 'MI', 'OK', 'NJ', 'CO']) {
      const beforeCutoff = evaluateBodyReadSchedule({
        lastCheckedOn: '2026-12-20',
        seatChangeDay: null,
        state,
        officeTypeId: 'city-council',
        today: '2026-12-30',
      });
      expect(beforeCutoff).toEqual({
        nextReadOn: FORCED_REREAD_CUTOFF_DATE,
        due: false,
        reason: 'forced_post_jan_reread',
      });

      const afterCutoff = evaluateBodyReadSchedule({
        lastCheckedOn: '2026-12-20',
        seatChangeDay: null,
        state,
        officeTypeId: 'city-council',
        today: '2027-01-06',
      });
      expect(afterCutoff).toEqual({
        nextReadOn: '2027-01-06',
        due: true,
        reason: 'forced_post_jan_reread',
      });

      // Once re-read on/after 2027-01-05, normal cadence resumes.
      expect(
        computeNextBodyReadOn({
          lastCheckedOn: '2027-01-05',
          seatChangeDay: null,
          state,
          officeTypeId: 'city-council',
          today: '2027-01-06',
        }),
      ).toBe('2027-07-06');
    }
  });

  it('applies the forced re-read rule to NY fire districts only, not NY city councils', () => {
    expect(
      evaluateBodyReadSchedule({
        lastCheckedOn: '2026-12-10',
        seatChangeDay: null,
        state: 'NY',
        officeTypeId: 'fire-district-board',
        today: '2027-01-05',
      }),
    ).toEqual({
      nextReadOn: '2027-01-05',
      due: true,
      reason: 'forced_post_jan_reread',
    });

    expect(
      evaluateBodyReadSchedule({
        lastCheckedOn: '2026-12-10',
        seatChangeDay: null,
        state: 'NY',
        officeTypeId: 'city-council',
        today: '2027-01-05',
      }),
    ).toEqual({
      nextReadOn: '2027-06-10',
      due: false,
      reason: 'semiannual_refresh',
    });
  });

  it('schedules post-seat-change checkpoints at +7d, +21d, and +45d then falls back to semiannual', () => {
    expect(POST_SEAT_CHANGE_OFFSETS_DAYS).toEqual([7, 21, 45]);
    const seatChangeDay = '2027-04-20';

    expect(
      evaluateBodyReadSchedule({
        lastCheckedOn: '2027-04-15',
        seatChangeDay,
        state: 'WI',
        officeTypeId: 'city-council',
        today: '2027-04-27',
      }),
    ).toEqual({
      nextReadOn: '2027-04-27',
      due: true,
      reason: 'post_seat_change_7d',
    });

    expect(
      evaluateBodyReadSchedule({
        lastCheckedOn: '2027-04-27',
        seatChangeDay,
        state: 'WI',
        officeTypeId: 'city-council',
        today: '2027-05-01',
      }),
    ).toEqual({
      nextReadOn: '2027-05-11',
      due: false,
      reason: 'post_seat_change_21d',
    });

    expect(
      evaluateBodyReadSchedule({
        lastCheckedOn: '2027-05-12',
        seatChangeDay,
        state: 'WI',
        officeTypeId: 'city-council',
        today: '2027-06-04',
      }),
    ).toEqual({
      nextReadOn: '2027-06-04',
      due: true,
      reason: 'post_seat_change_45d',
    });

    // After the +45d check completes, falls back to twice-yearly (182 days).
    expect(ROUTINE_SEMIANNUAL_DAYS).toBe(182);
    expect(
      evaluateBodyReadSchedule({
        lastCheckedOn: '2027-06-04',
        seatChangeDay,
        state: 'WI',
        officeTypeId: 'city-council',
        today: '2027-06-05',
      }),
    ).toEqual({
      nextReadOn: '2027-12-03',
      due: false,
      reason: 'semiannual_refresh',
    });
  });

  it('schedules never-checked bodies outside forced states immediately on today', () => {
    expect(
      evaluateBodyReadSchedule({
        lastCheckedOn: null,
        seatChangeDay: null,
        state: 'OH',
        officeTypeId: 'school-board',
        today: '2027-02-10',
      }),
    ).toEqual({
      nextReadOn: '2027-02-10',
      due: true,
      reason: 'never_checked',
    });
  });
});

describe('evaluateBoardPageAlarms', () => {
  it('emits stale_after_45_days when today >= seatChangeDay + 45d and content hash is unchanged', () => {
    const hash = 'a'.repeat(64);
    // Day 44: not yet stale
    expect(
      evaluateBoardPageAlarms({
        state: 'WI',
        unitKey: 'census:550101',
        officeTypeId: 'city-council',
        today: '2027-06-03',
        seatChangeDay: '2027-04-20',
        lastCheckedOn: '2027-06-03',
        priorContentSha256: hash,
        currentContentSha256: hash,
      }),
    ).toEqual([]);

    // Day 45: unchanged hash -> stale_after_45_days alarm
    const alarms = evaluateBoardPageAlarms({
      state: 'WI',
      unitKey: 'census:550101',
      officeTypeId: 'city-council',
      today: '2027-06-04',
      seatChangeDay: '2027-04-20',
      lastCheckedOn: '2027-06-04',
      priorContentSha256: hash,
      currentContentSha256: hash,
    });
    expect(alarms).toEqual([
      {
        alarmId: 'bpa:WI:census:550101:stale_after_45_days',
        state: 'WI',
        unitKey: 'census:550101',
        officeTypeId: 'city-council',
        kind: 'stale_after_45_days',
        detectedOn: '2027-06-04',
        seatChangeDay: '2027-04-20',
        lastCheckedOn: '2027-06-04',
      },
    ]);

    // Changed hash -> no stale alarm
    expect(
      evaluateBoardPageAlarms({
        state: 'WI',
        unitKey: 'census:550101',
        officeTypeId: 'city-council',
        today: '2027-06-04',
        seatChangeDay: '2027-04-20',
        lastCheckedOn: '2027-06-04',
        priorContentSha256: hash,
        currentContentSha256: 'b'.repeat(64),
      }),
    ).toEqual([]);
  });

  it('emits half_names_gone and host_refused zero-PII alarms cleanly', () => {
    const oldText = [
      'Village Board',
      'Trustee: Alice One',
      'Trustee: Bob Two',
      'Trustee: Carol Three',
      'Trustee: David Four',
    ].join('\n');
    const halfGoneText = ['Village Board', 'Trustee: Alice One', 'Trustee: Bob Two'].join('\n');
    const diff = diffPageNames(oldText, halfGoneText);
    expect(diff.halfNamesGone).toBe(true);
    expect(diff.alarm).toBe('half_names_gone');

    const alarms = evaluateBoardPageAlarms({
      state: 'MI',
      unitKey: 'census:260101',
      officeTypeId: 'city-council',
      today: '2027-01-12',
      lastCheckedOn: '2027-01-12',
      nameDiff: diff,
      refusalReason: 'challenge',
    });
    expect(alarms).toEqual([
      {
        alarmId: 'bpa:MI:census:260101:half_names_gone',
        state: 'MI',
        unitKey: 'census:260101',
        officeTypeId: 'city-council',
        kind: 'half_names_gone',
        detectedOn: '2027-01-12',
        lastCheckedOn: '2027-01-12',
        oldNameCount: 4,
        newNameCount: 2,
        removedNameCount: 2,
      },
      {
        alarmId: 'bpa:MI:census:260101:host_refused',
        state: 'MI',
        unitKey: 'census:260101',
        officeTypeId: 'city-council',
        kind: 'host_refused',
        detectedOn: '2027-01-12',
        lastCheckedOn: '2027-01-12',
        refusalReason: 'challenge',
      },
    ]);
  });
});
