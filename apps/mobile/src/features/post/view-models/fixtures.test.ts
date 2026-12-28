import { describe, expect, it } from 'vitest';

import type { ViewState } from '@/lib/view-state';

import * as createFixtures from './create.fixtures';
import * as postFixtures from './post.fixtures';

function dataOf<D>(view: ViewState<D>): D {
  if (view.status !== 'ready') throw new Error(`expected ready, got ${view.status}`);
  return view.data;
}

const FAILURES = [
  'TooManyPhotos',
  'PhotosOrVideo',
  'PhotosBlocked',
  'CameraDenied',
  'CameraBlocked',
  'CameraFailed',
  'UnsupportedFormat',
  'PhotoTooLarge',
  'VideoTooLong',
  'PrepareFailed',
  'LinksNotAllowed',
  'AccountSuspended',
];

describe('the post fixtures', () => {
  it('are the states of the create screen', () => {
    expect(Object.keys(createFixtures).sort()).toEqual(
      [
        'createStart',
        'createStartDialog',
        'createStartDragging',
        'createPicking',
        'createTextNew',
        'createTextIdle',
        'createTextSelected',
        'createTextTyping',
        'createTextSnapped',
        'createTurning',
        'createBin',
        'createStickers',
        'createStickerSelected',
        'createStickerTray',
        'createTextPosition',
        'createTextLong',
        'createTextEdge',
        'createTextFull',
        'createBoxLimit',
        'createEmptySlideNotice',
        'createTextRemovedToast',
        'createPhotoOne',
        'createPhotoMany',
        'createStripDragging',
        'createStripFull',
        'createPhotoText',
        'createSquare',
        'createPreparing',
        'createDetails',
        'createDetailsVideo',
        'createDetailsTags',
        'createTagPicker',
        'createTagPickerPeople',
        'createTagPickerPersonChosen',
        'createTagPickerLoading',
        'createTagPickerEmpty',
        'createTagLimit',
        'createAllUnknown',
        'createLongText',
        'createDetailsLongCaption',
        'createPaused',
        'createWebVideoPaused',
        'createUploadBusy',
        'createDiscard',
        'createDialogDetails',
        ...FAILURES.map((name) => `createFailed${name}`),
      ].sort(),
    );
  });

  it('show the create stages with their media', () => {
    expect(createFixtures.createDetails.studio.slides.map((slide) => slide.kind)).toContain('text');
    expect(createFixtures.createStripFull.studio.slides).toHaveLength(10);
    expect(createFixtures.createDetails.draftCaption).toHaveLength(140);
    expect(createFixtures.createDetailsTags.tags).toHaveLength(3);
    expect(createFixtures.createTagLimit.tags).toHaveLength(5);
    expect(createFixtures.createTagPicker.tagPicker.results.map((result) => result.kind)).toEqual([
      'office',
      'office',
      'user',
      'user',
    ]);
    expect(
      createFixtures.createTagPickerPeople.tagPicker.results.map((result) => result.kind),
    ).toEqual(['office', 'person', 'person', 'user']);
    expect(createFixtures.createTagPickerPersonChosen.tags).toEqual([
      {
        id: '01890000-0000-7000-8000-000000000921',
        kind: 'person',
        label: 'Fixture Candidate Lee',
      },
    ]);
    expect(createFixtures.createStartDialog).toMatchObject({
      presentation: 'dialog',
      capabilities: { drop: true },
    });
    expect(createFixtures.createPaused.flags.postingOpen).toEqual({
      enabled: false,
      message: 'Posting is paused for maintenance.',
    });
    expect(createFixtures.createFailedTooManyPhotos.media).toHaveLength(10);
    expect(createFixtures.createFailedTooManyPhotos.onAddMore).toBeNull();
    for (const fixture of Object.values(createFixtures)) {
      for (const item of fixture.media) {
        // A slide of words has no file: it is drawn from its design.
        const drawn = fixture.studio.slides.some(
          (slide) => slide.id === item.id && slide.kind === 'text',
        );
        expect(drawn ? item.previewUri === '' : item.previewUri.startsWith('/dev-fixtures/')).toBe(
          true,
        );
      }
    }
  });

  it('are the states of the post page', () => {
    expect(Object.keys(postFixtures).sort()).toEqual(
      [
        'postLoading',
        'postPhoto',
        'postCarousel',
        'postVideo',
        'postSquare',
        'postProcessing',
        'postHeld',
        'postRemoved',
        'postFailed',
        'postNoComments',
        'postComments',
        'postReplies',
        'postCommentPending',
        'postCommentHeld',
        'postComposerError',
        'postReplying',
        'postSignedOut',
        'postDialog',
        'postNotFound',
        'postError',
        'postOffline',
        'postStale',
        'postReportSheet',
        'postReportSent',
        'postBlockDialog',
        'postDeleteConfirm',
        'postShareMenu',
        'postLongCaption',
        'postLongText',
        'postRepostDialog',
        'postReposted',
        'postRepostError',
        'postShared',
        'postSharedHeld',
      ].sort(),
    );
  });

  it('show the post states with the right people and controls', () => {
    const photo = dataOf(postFixtures.postPhoto);
    expect(photo.entry.post.author.handle).toBe('test_bell');
    expect(photo.state).toBe('live');
    expect(dataOf(postFixtures.postCarousel).entry.post.media).toHaveLength(3);
    expect(dataOf(postFixtures.postComments).comments.items).toHaveLength(4);
    const replies = dataOf(postFixtures.postReplies).comments.items[0];
    expect(replies?.replies).toHaveLength(2);
    expect(replies?.moreReplies?.remaining).toBe(3);
    for (const fixture of [
      postFixtures.postProcessing,
      postFixtures.postHeld,
      postFixtures.postRemoved,
      postFixtures.postFailed,
    ]) {
      const data = dataOf(fixture);
      expect(data.entry.post.viewer.isAuthor).toBe(true);
      expect(data.entry.menu.onShare).toBeNull();
    }
    expect(dataOf(postFixtures.postRemoved).composer.mode).toBe('closed');
    expect(dataOf(postFixtures.postFailed).onRetryMedia).not.toBeNull();
    const signedOut = dataOf(postFixtures.postSignedOut);
    expect(signedOut.composer.mode).toBe('signedOut');
    expect(signedOut.repost).toBeNull();
    expect(signedOut.presentation).toBe('page');
    expect(signedOut.comments.items.length).toBeGreaterThanOrEqual(2);
    expect(signedOut.publicPage?.signUpHref).toBe(
      `/sign-in?next=${encodeURIComponent(`/p/${signedOut.entry.post.id}`)}`,
    );
    for (const [name, state] of Object.entries(postFixtures)) {
      if (name === 'postSignedOut' || state.status !== 'ready') continue;
      expect(state.data.publicPage, name).toBeNull();
    }
    expect(dataOf(postFixtures.postComposerError).composer.errorCode).toBe('links_not_allowed');
    expect(dataOf(postFixtures.postDialog).presentation).toBe('dialog');
    expect(postFixtures.postNotFound).toMatchObject({ status: 'error', code: 'not_found' });
    expect(postFixtures.postStale).toEqual({ ...postFixtures.postPhoto, stale: true });
    expect(dataOf(postFixtures.postDeleteConfirm).confirmDelete).toMatchObject({ kind: 'post' });
    expect(dataOf(postFixtures.postShareMenu).shareMenu.open).toBe(true);
    const long = dataOf(postFixtures.postLongCaption).entry.post.caption ?? '';
    expect(long).toHaveLength(2200);
    expect(long.match(/https:\/\//g)).toHaveLength(3);
  });
});
