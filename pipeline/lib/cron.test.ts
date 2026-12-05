import { describe, expect, it } from 'vitest';
import { CronError, firesEvery, parseCron } from './cron.ts';

describe('parseCron and firesEvery', () => {
  it("'41 5 * * *' fires every day and not every hour", () => {
    const cron = parseCron('41 5 * * *');
    expect(firesEvery(cron, 'day')).toBe(true);
    expect(firesEvery(cron, 'week')).toBe(true);
    expect(firesEvery(cron, 'hour')).toBe(false);
  });

  it("'41 5 * * 1' fires every week and not every day", () => {
    const cron = parseCron('41 5 * * 1');
    expect(firesEvery(cron, 'week')).toBe(true);
    expect(firesEvery(cron, 'month')).toBe(true);
    expect(firesEvery(cron, 'day')).toBe(false);
  });

  it("'17 * * * *' fires every hour", () => {
    expect(firesEvery(parseCron('17 * * * *'), 'hour')).toBe(true);
    expect(firesEvery(parseCron('29 * * * *'), 'day')).toBe(true);
  });

  it("'23 6 20 10 *' fires every year and not every month", () => {
    const cron = parseCron('23 6 20 10 *');
    expect(firesEvery(cron, 'year')).toBe(true);
    expect(firesEvery(cron, 'month')).toBe(false);
    expect(firesEvery(cron, 'week')).toBe(false);
  });

  it("'13 4 1 * *' fires every month and not every week", () => {
    const cron = parseCron('13 4 1 * *');
    expect(firesEvery(cron, 'month')).toBe(true);
    expect(firesEvery(cron, 'week')).toBe(false);
  });

  it('reads lists, ranges and steps', () => {
    expect(firesEvery(parseCron('0,30 */2 * * *'), 'hour')).toBe(false);
    expect(firesEvery(parseCron('5 0-23 * * *'), 'hour')).toBe(true);
    expect(firesEvery(parseCron('5 6 * * 1-5'), 'week')).toBe(true);
    expect(firesEvery(parseCron('5 6 * * 1-5'), 'day')).toBe(false);
    expect(firesEvery(parseCron('5 6 * * 0-6'), 'day')).toBe(true);
    expect(firesEvery(parseCron('5 6 * 1/3 *'), 'year')).toBe(true);
    expect(firesEvery(parseCron('5 6 * 1/3 *'), 'month')).toBe(false);
    expect([...parseCron('*/15 * * * *').minutes]).toEqual([0, 15, 30, 45]);
    expect([...parseCron('5 6 * * 7').daysOfWeek]).toEqual([0]);
  });

  it('a restricted day of month and day of week fire on either', () => {
    // The 1st of each month or any Monday: every week has a Monday.
    expect(firesEvery(parseCron('0 0 1 * 1'), 'week')).toBe(true);
    expect(firesEvery(parseCron('0 0 1 * 1'), 'day')).toBe(false);
  });

  it('a six-field cron throws', () => {
    expect(() => parseCron('0 41 5 * * *')).toThrow(CronError);
  });

  it('a value out of range, a backward range or a word throws', () => {
    expect(() => parseCron('60 5 * * *')).toThrow(CronError);
    expect(() => parseCron('5 24 * * *')).toThrow(CronError);
    expect(() => parseCron('5 5 0 * *')).toThrow(CronError);
    expect(() => parseCron('5 9-3 * * *')).toThrow(CronError);
    expect(() => parseCron('5 5 * * MON')).toThrow(CronError);
    expect(() => parseCron('5 5 * * */0')).toThrow(CronError);
  });
});
