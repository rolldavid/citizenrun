import { describe, expect, it } from 'vitest';
import { LIMITS } from './limits.ts';

describe('LIMITS', () => {
  it('the client error limit is 4,096 bytes', () => {
    expect(LIMITS.clientErrorBytes).toBe(4096);
  });

  it('LIMITS holds the civic and run keys', () => {
    expect(Object.keys(LIMITS).sort()).toEqual([
      'clientErrorBytes',
      'fieldReportsPerDay',
      'followsPerDay',
      'notificationsPerActorTargetDay',
      'publicDeclarationsAtOnce',
      'reminderEmailsPerDay',
      'reportNoteChars',
      'runTapsPerDayNew',
    ]);
  });

  it('run and notification limits', () => {
    expect(LIMITS.runTapsPerDayNew).toBe(5);
    expect(LIMITS.publicDeclarationsAtOnce).toBe(3);
    expect(LIMITS.reminderEmailsPerDay).toBe(5);
    expect(LIMITS.notificationsPerActorTargetDay).toBe(1);
    expect(LIMITS).not.toHaveProperty('pushBatchMinutes');
    expect(LIMITS).not.toHaveProperty('calendarFeedPerHour');
  });

  it('the follow limit has a new-account value', () => {
    expect(LIMITS.followsPerDay).toEqual({ newAccount: 100, established: 400 });
  });

  it('field reports are ten a day', () => {
    expect(LIMITS.fieldReportsPerDay).toBe(10);
  });

  it('a report note is at most 1,000 characters', () => {
    expect(LIMITS.reportNoteChars).toBe(1000);
  });

  it('LIMITS repeats no constant another contract owns', () => {
    for (const key of [
      'bioChars',
      'nameChars',
      'emailCodeAttempts',
      'exportsPerDay',
      'uploadPhotoBytes',
    ]) {
      expect(LIMITS).not.toHaveProperty(key);
    }
  });
});
