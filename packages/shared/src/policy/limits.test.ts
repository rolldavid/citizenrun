import { describe, expect, it } from 'vitest';
import { FEED_CONSTANTS } from '../feed/constants.ts';
import { LIMITS } from './limits.ts';

describe('LIMITS', () => {
  it('the client error limit is 4,096 bytes', () => {
    expect(LIMITS.clientErrorBytes).toBe(4096);
  });

  it('LIMITS holds the civic, run, social and feed keys', () => {
    expect(Object.keys(LIMITS).sort()).toEqual([
      'aiScreensPerDay',
      'calendarFollowedOffices',
      'captionChars',
      'claimEvidenceChars',
      'claimsOpen',
      'claimsPer30Days',
      'clientErrorBytes',
      'commentChars',
      'commentsPerDay',
      'feedEventsPerBatch',
      'feedSnapshotBuildSeconds',
      'fieldReportsPerDay',
      'followListMaxForOthers',
      'followListPage',
      'followsPerDay',
      'helpNoticePerPairDays',
      'helpOffersPerDay',
      'likesPerDay',
      'notificationsPerActorTargetDay',
      'openRunsAtOnce',
      'photosPerPost',
      'postsPerDay',
      'publicDeclarationsAtOnce',
      'reminderEmailsPerDay',
      'reportNoteChars',
      'reportsPerDay',
      'repostNoteChars',
      'runTapsPerDayNew',
      'slideBoxChars',
      'slideBoxLineBreaks',
      'slideBoxes',
      'slideChars',
      'slideStickerChars',
      'slideStickers',
      'tagsPerPost',
      'videoSeconds',
      'videosPerPost',
    ]);
  });

  it('social limits', () => {
    expect(LIMITS.postsPerDay).toEqual({ newAccount: 5, established: 20 });
    expect(LIMITS.commentsPerDay).toEqual({ newAccount: 30, established: 200 });
    expect(LIMITS.likesPerDay).toBe(1000);
    expect(LIMITS.reportsPerDay).toBe(20);
    expect(LIMITS.aiScreensPerDay).toBe(20);
    expect(LIMITS.photosPerPost).toBe(10);
    expect(LIMITS.videosPerPost).toBe(1);
    expect(LIMITS.videoSeconds).toBe(60);
    expect(LIMITS.tagsPerPost).toBe(5);
    expect(LIMITS.captionChars).toBe(2200);
    expect(LIMITS.slideBoxes).toBe(8);
    expect(LIMITS.slideBoxChars).toBe(400);
    expect(LIMITS.slideBoxLineBreaks).toBe(10);
    expect(LIMITS.slideChars).toBe(800);
    expect(LIMITS.slideStickers).toBe(10);
    expect(LIMITS.slideStickerChars).toBe(80);
    expect(LIMITS.commentChars).toBe(1000);
    expect(LIMITS.followListPage).toBe(50);
    expect(LIMITS.followListMaxForOthers).toBe(1000);
    expect(LIMITS.calendarFollowedOffices).toBe(200);
    expect(LIMITS.reportNoteChars).toBe(1000);
    expect(LIMITS.repostNoteChars).toBe(280);
  });

  it('no number owned elsewhere', () => {
    for (const key of [
      'uploadVideoBytesPhone',
      'uploadVideoBytesWeb',
      'uploadsPerDay',
      'aiScreenTimeoutSeconds',
      'bioChars',
      'nameChars',
    ]) {
      expect(LIMITS, key).not.toHaveProperty(key);
    }
  });

  it('run and notification limits', () => {
    expect(LIMITS.runTapsPerDayNew).toBe(5);
    expect(LIMITS.openRunsAtOnce).toBe(3);
    expect(LIMITS.publicDeclarationsAtOnce).toBe(3);
    expect(LIMITS.reminderEmailsPerDay).toBe(5);
    expect(LIMITS.notificationsPerActorTargetDay).toBe(1);
    expect(LIMITS).not.toHaveProperty('pushBatchMinutes');
    expect(LIMITS).not.toHaveProperty('calendarFeedPerHour');
  });

  it('one feed build per 30 seconds', () => {
    expect(LIMITS.feedSnapshotBuildSeconds).toBe(30);
    expect(LIMITS.feedSnapshotBuildSeconds).toBe(FEED_CONSTANTS.snapshotMinIntervalSeconds);
  });

  it('100 feed events a batch', () => {
    expect(LIMITS.feedEventsPerBatch).toBe(100);
    expect(LIMITS).not.toHaveProperty('feedBatchesPerMinute');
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

  it('help offers are 20 a day', () => {
    expect(LIMITS.helpOffersPerDay).toBe(20);
  });

  it('one help notice per pair per 30 days', () => {
    expect(LIMITS.helpNoticePerPairDays).toBe(30);
  });

  it('one open claim and 3 claims per 30 days', () => {
    expect(LIMITS.claimsOpen).toBe(1);
    expect(LIMITS.claimsPer30Days).toBe(3);
  });

  it('claim evidence is at most 2,000 characters', () => {
    expect(LIMITS.claimEvidenceChars).toBe(2000);
  });
});
