import { describe, expect, it } from 'vitest';
import type { ReportReason } from '../schemas/safety.ts';
import { eachZone } from '../testing/index.ts';
import {
  AUTO_HIDE_DISTINCT_ADDRESSES,
  REPORTER_DISMISSED_LIMIT,
  REPORTER_MIN_AGE_DAYS,
  autoHide,
  countsTowardHide,
} from './auto-hide.ts';
import type { AutoHideTarget, OpenReport } from './auto-hide.ts';

const POST: AutoHideTarget = { type: 'post', hasMedia: false };
const POST_WITH_MEDIA: AutoHideTarget = { type: 'post', hasMedia: true };
const COMMENT: AutoHideTarget = { type: 'comment', hasMedia: false };
const USER: AutoHideTarget = { type: 'user', hasMedia: false };
const ROOM_MESSAGE: AutoHideTarget = { type: 'room_message', hasMedia: false };
const ROOM_PHOTO: AutoHideTarget = { type: 'room_message', hasMedia: true };
const ROOM: AutoHideTarget = { type: 'room', hasMedia: true };

/** A counting report (✓ in the table). */
function yes(reason: ReportReason, addr: string | null): OpenReport {
  return { reason, countsTowardHide: true, reporterAddrHash: addr };
}

/** A report that does not count (✗ in the table). */
function no(reason: ReportReason, addr: string | null): OpenReport {
  return { reason, countsTowardHide: false, reporterAddrHash: addr };
}

describe('L-auto-hide constants', () => {
  it('three addresses, seven days, three dismissed', () => {
    expect(AUTO_HIDE_DISTINCT_ADDRESSES).toBe(3);
    expect(REPORTER_MIN_AGE_DAYS).toBe(7);
    expect(REPORTER_DISMISSED_LIMIT).toBe(3);
  });
});

describe('autoHide', () => {
  it('row 1: three counting reports from three addresses hide a post', () => {
    expect(
      autoHide(POST, [yes('harassment', 'a'), yes('spam', 'b'), yes('harassment', 'c')]),
    ).toEqual({ hide: true, trigger: 'three_reports', alert: 'now' });
  });

  it('a message of a room is held as a post is, and a room itself never is', () => {
    const three = [yes('spam', 'a'), yes('spam', 'b'), yes('spam', 'c')];
    expect(autoHide(ROOM_MESSAGE, three)).toMatchObject({ hide: true, trigger: 'three_reports' });
    expect(autoHide(ROOM_MESSAGE, three.slice(1)).hide).toBe(false);
    for (const reason of ['child_safety', 'intimate_image'] as const) {
      expect(autoHide(ROOM_PHOTO, [yes(reason, 'a')])).toMatchObject({ hide: true, alert: 'now' });
      expect(autoHide(ROOM_PHOTO, [no(reason, 'a')]).hide).toBe(false);
      expect(autoHide(ROOM_MESSAGE, [yes(reason, 'a')]).hide).toBe(false);
      expect(autoHide(ROOM, [yes(reason, 'a'), ...three]).hide).toBe(false);
    }
  });

  it('row 2: three counting reports from two addresses do not hide', () => {
    expect(
      autoHide(POST, [yes('harassment', 'a'), yes('spam', 'a'), yes('harassment', 'b')]),
    ).toEqual({ hide: false, trigger: null, alert: 'digest' });
  });

  it('row 3: two counting reports of three do not hide', () => {
    expect(
      autoHide(POST, [yes('harassment', 'a'), no('harassment', 'b'), yes('harassment', 'c')]),
    ).toEqual({ hide: false, trigger: null, alert: 'digest' });
  });

  it('row 4: one counting child safety report hides a post with media', () => {
    expect(autoHide(POST_WITH_MEDIA, [yes('child_safety', 'a')])).toEqual({
      hide: true,
      trigger: 'child_safety',
      alert: 'now',
    });
  });

  it('row 5: child safety is the trigger even when three addresses also hold', () => {
    expect(
      autoHide(POST_WITH_MEDIA, [yes('child_safety', 'a'), yes('spam', 'b'), yes('spam', 'c')]),
    ).toEqual({ hide: true, trigger: 'child_safety', alert: 'now' });
  });

  it('row 6: child safety comes before an intimate image', () => {
    expect(
      autoHide(POST_WITH_MEDIA, [yes('intimate_image', 'a'), yes('child_safety', 'b')]),
    ).toEqual({ hide: true, trigger: 'child_safety', alert: 'now' });
  });

  it('row 7: an intimate image report on a post without media alerts but does not hide', () => {
    expect(autoHide(POST, [yes('intimate_image', 'a')])).toEqual({
      hide: false,
      trigger: null,
      alert: 'now',
    });
  });

  it('row 8: a threat on a comment alerts at once and never hides by itself', () => {
    expect(autoHide(COMMENT, [yes('threat', 'a')])).toEqual({
      hide: false,
      trigger: null,
      alert: 'now',
    });
  });

  it('row 9: a user is never hidden by reports', () => {
    expect(autoHide(USER, [yes('spam', 'a'), yes('spam', 'b'), yes('spam', 'c')])).toEqual({
      hide: false,
      trigger: null,
      alert: 'digest',
    });
  });

  it('row 10: a report that does not count never hides, but an intimate image still alerts', () => {
    expect(autoHide(POST_WITH_MEDIA, [no('intimate_image', 'a')])).toEqual({
      hide: false,
      trigger: null,
      alert: 'now',
    });
  });

  it('null address hashes never count as addresses', () => {
    expect(autoHide(POST, [yes('spam', 'a'), yes('spam', null), yes('spam', null)])).toEqual({
      hide: false,
      trigger: null,
      alert: 'digest',
    });
  });

  it('a comment needs three addresses: one child safety report alerts but does not hide', () => {
    expect(autoHide(COMMENT, [yes('child_safety', 'a')])).toEqual({
      hide: false,
      trigger: null,
      alert: 'now',
    });
  });

  it('a comment with three counting addresses is hidden by three reports', () => {
    expect(autoHide(COMMENT, [yes('spam', 'a'), yes('spam', 'b'), yes('spam', 'c')])).toEqual({
      hide: true,
      trigger: 'three_reports',
      alert: 'now',
    });
  });

  it('the urgent reason wins over three reports, and needs media', () => {
    const reports = [yes('intimate_image', 'a'), yes('spam', 'b'), yes('spam', 'c')];
    expect(autoHide(POST_WITH_MEDIA, reports)).toEqual({
      hide: true,
      trigger: 'intimate_image',
      alert: 'now',
    });
    expect(autoHide(POST, reports)).toEqual({ hide: true, trigger: 'three_reports', alert: 'now' });
  });

  it('only a counting urgent report hides: a counting spam beside a non-counting child safety', () => {
    expect(autoHide(POST_WITH_MEDIA, [no('child_safety', 'a'), yes('spam', 'b')])).toEqual({
      hide: false,
      trigger: null,
      alert: 'now',
    });
  });

  it('no open reports', () => {
    expect(autoHide(POST_WITH_MEDIA, [])).toEqual({ hide: false, trigger: null, alert: 'digest' });
  });
});

describe('countsTowardHide', () => {
  const NOW = new Date('2027-03-05T12:00:00.000Z');
  // 7 × 24 hours before NOW, worked by hand.
  const SEVEN_DAYS_BEFORE = new Date('2027-02-26T12:00:00.000Z');
  const ONE_MS_LATER = new Date('2027-02-26T12:00:00.001Z');

  it('a reporter counts from 7 days and until three dismissed reports', async () => {
    await eachZone(() => {
      expect(countsTowardHide(SEVEN_DAYS_BEFORE, 0, NOW)).toBe(true);
      expect(countsTowardHide(ONE_MS_LATER, 0, NOW)).toBe(false);
      expect(countsTowardHide(SEVEN_DAYS_BEFORE, 2, NOW)).toBe(true);
      expect(countsTowardHide(SEVEN_DAYS_BEFORE, 3, NOW)).toBe(false);
    });
  });

  it('an impossible dismissed count throws', () => {
    expect(() => countsTowardHide(SEVEN_DAYS_BEFORE, -1, NOW)).toThrow(RangeError);
    expect(() => countsTowardHide(SEVEN_DAYS_BEFORE, 1.5, NOW)).toThrow(RangeError);
  });
});
