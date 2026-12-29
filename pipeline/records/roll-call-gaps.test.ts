import { describe, expect, it } from 'vitest';
import { filingsRunContext } from '../testing/filings.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  CONTINUOUS_JANUARY_NUMBERING_STATES,
  SEQUENTIALLY_NUMBERED_STATES,
  detectChamberRollCallGaps,
  evaluateNumberedRollCallGaps,
  extractRollCallNumber,
  isSequentiallyNumberedState,
  readRollCallNumbersState,
  restartsNumbersInJanuary,
  writeRollCallNumbersState,
} from './roll-call-gaps.ts';

describe('numbered roll-call gap check', () => {
  it('tracks the exact 13 sequentially numbered states and marks RI and DE as continuous across January', () => {
    expect(SEQUENTIALLY_NUMBERED_STATES).toEqual([
      'CT',
      'DE',
      'IL',
      'KY',
      'MD',
      'NC',
      'NE',
      'PA',
      'RI',
      'SC',
      'TX',
      'WI',
      'WV',
    ]);
    expect(SEQUENTIALLY_NUMBERED_STATES).toHaveLength(13);
    expect([...CONTINUOUS_JANUARY_NUMBERING_STATES].sort()).toEqual(['DE', 'RI']);

    for (const state of SEQUENTIALLY_NUMBERED_STATES) {
      expect(isSequentiallyNumberedState(state)).toBe(true);
      expect(restartsNumbersInJanuary(state), state).toBe(state !== 'RI' && state !== 'DE');
    }
    expect(isSequentiallyNumberedState('CA')).toBe(false);
  });

  it('raises a morning alarm when a roll-call number is skipped or a floor day has no roll call', () => {
    const gap = detectChamberRollCallGaps({
      state: 'MD',
      chamber: 'md-house',
      sessionId: '2027RS',
      year: 2027,
      previous: {
        state: 'MD',
        chamber: 'md-house',
        sessionId: '2027RS',
        year: 2027,
        lastNumber: 10,
        lastVoteDate: '2027-01-18',
        updatedAt: '2027-01-19T06:00:00.000Z',
      },
      observedNumbers: [11, 13, 14],
      floorDays: ['2027-01-19', '2027-01-20'],
      rollCallDates: ['2027-01-19'],
      today: '2027-01-21',
    });

    expect(gap.restarted).toBe(false);
    expect(gap.expectedStart).toBe(11);
    expect(gap.highestNumber).toBe(14);
    expect(gap.missingNumbers).toEqual([12]);
    expect(gap.floorDaysWithoutCalls).toEqual(['2027-01-20']);
    expect(gap.alarm).toBe(true);
    expect(gap.reasons).toEqual(['skipped_roll_call_number', 'floor_day_without_roll_call']);
  });

  it('honors Rhode Island and Delaware NOT restarting roll-call numbers in January', () => {
    // Delaware 153rd General Assembly crosses from Dec 2025 (#215) to Jan 2026 (#216, #217): no gap!
    const deContinuous = detectChamberRollCallGaps({
      state: 'DE',
      chamber: 'de-house',
      sessionId: '153',
      year: 2026,
      previous: {
        state: 'DE',
        chamber: 'de-house',
        sessionId: '153',
        year: 2025,
        lastNumber: 215,
        lastVoteDate: '2025-12-18',
        updatedAt: '2025-12-19T06:00:00.000Z',
      },
      observedNumbers: [216, 217],
    });
    expect(deContinuous.restarted).toBe(false);
    expect(deContinuous.expectedStart).toBe(216);
    expect(deContinuous.missingNumbers).toEqual([]);
    expect(deContinuous.alarm).toBe(false);

    // Rhode Island crosses Jan 1 (#412 -> #414): skips #413 and DOES raise an alarm (does NOT expect #1..#413)!
    const riSkipped = detectChamberRollCallGaps({
      state: 'RI',
      chamber: 'ri-senate',
      sessionId: '2025-2026',
      year: 2026,
      previous: {
        state: 'RI',
        chamber: 'ri-senate',
        sessionId: '2025-2026',
        year: 2025,
        lastNumber: 412,
        lastVoteDate: '2025-12-20',
        updatedAt: '2025-12-21T06:00:00.000Z',
      },
      observedNumbers: [414, 415],
    });
    expect(riSkipped.restarted).toBe(false);
    expect(riSkipped.expectedStart).toBe(413);
    expect(riSkipped.missingNumbers).toEqual([413]);
    expect(riSkipped.alarm).toBe(true);

    // Delaware DOES restart at #1 when a brand-new General Assembly session begins (153 -> 154).
    const deNewAssembly = detectChamberRollCallGaps({
      state: 'DE',
      chamber: 'de-house',
      sessionId: '154',
      year: 2027,
      previous: {
        state: 'DE',
        chamber: 'de-house',
        sessionId: '153',
        year: 2026,
        lastNumber: 350,
        lastVoteDate: '2026-06-30',
        updatedAt: '2026-07-01T06:00:00.000Z',
      },
      observedNumbers: [1, 2, 3],
    });
    expect(deNewAssembly.restarted).toBe(true);
    expect(deNewAssembly.expectedStart).toBe(1);
    expect(deNewAssembly.missingNumbers).toEqual([]);
    expect(deNewAssembly.alarm).toBe(false);

    // Contrast: Texas restarts at #1 in January when the calendar year advances.
    const txJanuaryRestart = detectChamberRollCallGaps({
      state: 'TX',
      chamber: 'tx-house',
      sessionId: '90',
      year: 2027,
      previous: {
        state: 'TX',
        chamber: 'tx-house',
        sessionId: '90',
        year: 2026,
        lastNumber: 50,
        lastVoteDate: '2026-12-15',
        updatedAt: '2026-12-16T06:00:00.000Z',
      },
      observedNumbers: [1, 2],
    });
    expect(txJanuaryRestart.restarted).toBe(true);
    expect(txJanuaryRestart.expectedStart).toBe(1);
    expect(txJanuaryRestart.missingNumbers).toEqual([]);
    expect(txJanuaryRestart.alarm).toBe(false);
  });

  it('extracts sequence numbers from identifiers and URLs and persists state across runs', async () => {
    expect(extractRollCallNumber({ number: 42 })).toBe(42);
    expect(extractRollCallNumber({ identifier: 'Roll Call #108' })).toBe(108);
    expect(
      extractRollCallNumber({
        source_url: 'https://www.wvlegislature.gov/legisdocs/2027/RS/votes/house/00037.pdf',
      }),
    ).toBe(37);
    expect(
      extractRollCallNumber({
        source_url:
          'https://www.ncleg.gov/Legislation/Votes/RollCallVoteTranscript-2025-S-697.html',
      }),
    ).toBe(697);

    const bucket = createMemoryBucket();
    const ctx = filingsRunContext({ bucket, now: '2027-01-20T12:00:00.000Z' });
    const summary = evaluateNumberedRollCallGaps(
      [
        {
          state: 'WI',
          chamber: 'wi-house',
          sessionId: '2027',
          year: 2027,
          observedNumbers: [1, 2, 3],
          rollCallDates: ['2027-01-19'],
        },
        // Non-numbered state is ignored.
        {
          state: 'VA',
          chamber: 'va-house',
          sessionId: '2027',
          year: 2027,
          observedNumbers: [1, 5],
        },
      ],
      null,
      ctx.now.toISOString(),
    );

    expect(summary.results).toHaveLength(1);
    expect(summary.alarm).toBe(false);
    await writeRollCallNumbersState(ctx, summary.nextState);
    const loaded = await readRollCallNumbersState(ctx);
    expect(loaded?.chambers['WI:wi-house']?.lastNumber).toBe(3);

    // Identical chamber labels in different states keep separate state-scoped keys.
    const multiState = evaluateNumberedRollCallGaps(
      [
        {
          state: 'MD',
          chamber: 'house',
          sessionId: '2027RS',
          year: 2027,
          observedNumbers: [1, 2],
        },
        {
          state: 'PA',
          chamber: 'house',
          sessionId: '2027RS',
          year: 2027,
          observedNumbers: [1, 2, 3, 4],
        },
      ],
      loaded,
      ctx.now.toISOString(),
    );
    expect(multiState.nextState.chambers['MD:house']?.lastNumber).toBe(2);
    expect(multiState.nextState.chambers['PA:house']?.lastNumber).toBe(4);
  });
});
