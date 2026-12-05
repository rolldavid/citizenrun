import { describe, expect, it } from 'vitest';
import { cycleLabel, cycleOf, defaultPeriod, topicWindow, windowOf } from './window.ts';

// The suite runs under TZ=UTC and TZ=America/Los_Angeles; no case may depend on the zone.

const seat = (over: Partial<Parameters<typeof windowOf>[0]>) =>
  windowOf({
    seat: 'house',
    currentCycle: 2026,
    seatLastElectedCycle: null,
    upInCurrent: false,
    ownCommitteeCycles: [],
    ...over,
  });

describe('cycleOf', () => {
  it('the period of 2026-12-31 is 2026 and of 2027-01-01 is 2028', () => {
    expect(cycleOf('2026-12-31')).toBe(2026);
    expect(cycleOf('2027-01-01')).toBe(2028);
    expect(cycleOf('2025-01-01')).toBe(2026);
    expect(cycleOf('2027-03-05')).toBe(2028);
  });

  it('refuses a value that is not a calendar date', () => {
    expect(() => cycleOf('2026')).toThrow(RangeError);
    expect(() => cycleOf('2026-12-31T23:00:00Z')).toThrow(RangeError);
  });
});

describe('cycleLabel', () => {
  it('2026 reads 2025-26 and 2000 reads 1999-00', () => {
    expect(cycleLabel(2026)).toBe('2025-26');
    expect(cycleLabel(2000)).toBe('1999-00');
    expect(cycleLabel(2024)).toBe('2023-24');
  });
});

describe('windowOf', () => {
  it("a House seat's window is the current period", () => {
    expect(seat({ seatLastElectedCycle: 2024 })).toEqual([2026]);
  });

  it('a seat up this period has a one-period window', () => {
    expect(seat({ seat: 'senate', seatLastElectedCycle: 2020, upInCurrent: true })).toEqual([2026]);
  });

  it("Rosen's window is 2024 and 2026", () => {
    expect(seat({ seat: 'senate', seatLastElectedCycle: 2024 })).toEqual([2024, 2026]);
  });

  it('a class 3 seat last elected in 2022 spans three periods', () => {
    expect(seat({ seat: 'senate', seatLastElectedCycle: 2022 })).toEqual([2022, 2024, 2026]);
  });

  it('a senator with no known last election reads the current period', () => {
    expect(seat({ seat: 'senate', seatLastElectedCycle: null })).toEqual([2026]);
  });

  it("a challenger's window is its own committee's periods", () => {
    expect(seat({ seat: 'challenger', ownCommitteeCycles: [2028, 2026, 2024, 2026] })).toEqual([
      2024, 2026,
    ]);
    expect(seat({ seat: 'challenger', ownCommitteeCycles: [] })).toEqual([]);
  });
});

describe('defaultPeriod', () => {
  it('an unreported 2028 period is so-far and 2026 stays the default', () => {
    expect(
      defaultPeriod([
        { cycle: 2024, campaignReported: true },
        { cycle: 2026, campaignReported: true },
        { cycle: 2028, campaignReported: false },
      ]),
    ).toEqual({ defaultCycle: 2026, soFarCycle: 2028 });
  });

  it('an older unreported period is not so-far', () => {
    expect(
      defaultPeriod([
        { cycle: 2024, campaignReported: false },
        { cycle: 2026, campaignReported: true },
      ]),
    ).toEqual({ defaultCycle: 2026, soFarCycle: null });
  });

  it('no reported period gives no default', () => {
    expect(
      defaultPeriod([
        { cycle: 2026, campaignReported: false },
        { cycle: 2024, campaignReported: false },
      ]),
    ).toEqual({ defaultCycle: null, soFarCycle: 2026 });
    expect(defaultPeriod([])).toEqual({ defaultCycle: null, soFarCycle: null });
  });
});

describe('topicWindow', () => {
  it('a listed committee not yet due holds the topic window back', () => {
    expect(topicWindow([2028], true)).toEqual([2026]);
    expect(topicWindow([2024, 2026, 2028], true)).toEqual([2024, 2026]);
  });

  it('moves on when no listed committee is not yet due', () => {
    expect(topicWindow([2028], false)).toEqual([2028]);
    expect(topicWindow([2024, 2026], false)).toEqual([2024, 2026]);
    expect(topicWindow([], true)).toEqual([]);
  });
});
