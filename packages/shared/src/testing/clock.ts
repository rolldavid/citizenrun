import type { Clock } from '../clock.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

function toMs(at: Date | string): number {
  const ms = new Date(at).getTime();
  if (Number.isNaN(ms)) {
    throw new RangeError('FakeClock needs a valid date');
  }
  return ms;
}

/** A clock that never moves by itself; tests move it with `set` and `advance`. */
export class FakeClock implements Clock {
  #ms: number;

  /** Starts at `start`, or at the real time truncated to the second. */
  constructor(start?: Date | string) {
    this.#ms = start === undefined ? Math.floor(Date.now() / 1000) * 1000 : toMs(start);
  }

  /** The current fake time, as a new Date on each call. */
  now(): Date {
    return new Date(this.#ms);
  }

  /** Moves the clock to `at`. */
  set(at: Date | string): void {
    this.#ms = toMs(at);
  }

  /** Moves the clock forward by `ms` milliseconds (backward when negative). */
  advance(ms: number): void {
    this.#ms += ms;
  }

  /**
   * Leaves at least `ms` of the UTC day: a clock closer to its end goes on to the next one. For a test
   * that counts by the day and moves the clock, which else fails when it runs shortly before midnight.
   */
  leaveOfDay(ms: number): void {
    const left = DAY_MS - (this.#ms % DAY_MS);
    if (left < ms) {
      this.advance(left);
    }
  }
}
