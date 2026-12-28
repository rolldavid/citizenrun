import { createI18n } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { describe, expect, it, vi } from 'vitest';

import * as fixtures from '@/features/post/view-models/create.fixtures';
import type { CreateFailure, CreateViewModel } from '@/features/post/view-models/create.types';

import {
  isPaused,
  pausedBannerText,
  presentChoose,
  presentFailure,
  presentPost,
  presentTagResult,
  tagRowValue,
} from './present-create';

// An office's line is worded beside C-DeadlineLine's closing text. The parts that draw that line
// load modules only a page or a phone can, and this project has neither; the words need none.
vi.mock('@/ui/components/flag', () => ({ Flag: (): null => null }));
vi.mock('@/ui/components/text', () => ({ Text: (): null => null }));

// The typed t accepts catalog keys only; the presenter passes each key as a plain string.
const t = createI18n().getFixedT('en') as unknown as TFunction;
const CTX = { locale: 'en', now: new Date('2026-11-15T17:00:00.000Z') };

const OPEN = { enabled: true, message: null };
const OFF = { enabled: false, message: null };
const ALL_OPEN = { postingOpen: OPEN, uploadsOpen: OPEN, webVideoOpen: OPEN };
const PHONE = { capture: true, drop: false };
const WEB = { capture: false, drop: true };

function failed(failure: CreateFailure, base: CreateViewModel = fixtures.createStart) {
  return presentFailure({ ...base, failure }, t);
}

describe('the paused banner', () => {
  it('says nothing while everything is open', () => {
    expect(pausedBannerText({ flags: ALL_OPEN, capabilities: PHONE }, t)).toBeNull();
    expect(isPaused(ALL_OPEN)).toBe(false);
  });

  it("reads the switch's message, else the sentence of its code", () => {
    expect(pausedBannerText(fixtures.createPaused, t)).toBe('Posting is paused for maintenance.');
    expect(
      pausedBannerText({ flags: { ...ALL_OPEN, postingOpen: OFF }, capabilities: PHONE }, t),
    ).toBe('Posting is paused for now. Try again later.');
    const uploads = { ...ALL_OPEN, uploadsOpen: OFF };
    expect(pausedBannerText({ flags: uploads, capabilities: PHONE }, t)).toBe(
      t('errors:uploads_paused'),
    );
    expect(isPaused(uploads)).toBe(true);
    // Posting comes first when both are off.
    expect(
      pausedBannerText(
        {
          flags: { ...uploads, postingOpen: { enabled: false, message: 'Back at noon.' } },
          capabilities: PHONE,
        },
        t,
      ),
    ).toBe('Back at noon.');
  });

  it('says paused web video on the web alone, and nothing is paused by it', () => {
    const flags = { ...ALL_OPEN, webVideoOpen: OFF };
    expect(pausedBannerText({ flags, capabilities: WEB }, t)).toBe(t('errors:web_video_paused'));
    expect(pausedBannerText({ flags, capabilities: PHONE }, t)).toBeNull();
    expect(isPaused(flags)).toBe(false);
    expect(
      pausedBannerText(
        {
          flags: { ...ALL_OPEN, webVideoOpen: { enabled: false, message: 'Photos only today.' } },
          capabilities: WEB,
        },
        t,
      ),
    ).toBe('Photos only today.');
  });
});

describe('presentFailure', () => {
  it('nothing failed, nothing said', () => {
    expect(presentFailure(fixtures.createStart, t)).toBeNull();
  });

  it('a blocked permission opens settings and a denied camera is asked for again', () => {
    expect(failed('photos_blocked')).toEqual({
      kind: 'error',
      text: 'Photo access is off for this app. Allow it in Settings to choose photos.',
      action: 'openSettings',
    });
    expect(failed('camera_blocked')?.action).toBe('openSettings');
    expect(failed('camera_denied')).toEqual({
      kind: 'error',
      text: 'Allow camera access to take photos and videos.',
      action: 'allow',
    });
  });

  it('keeping the first ten photos is told as information', () => {
    expect(failed('too_many_photos')).toEqual({
      kind: 'info',
      text: 'You can post up to 10 photos. We kept the first 10.',
      action: null,
    });
  });

  it('every other failure is an error with nothing to press', () => {
    for (const failure of [
      'photos_or_video',
      'unsupported_format',
      'photo_too_large',
      'video_too_long',
      'video_too_large',
      'prepare_failed',
      'upload_failed',
      'daily_limit_reached',
      'links_not_allowed',
      'tag_not_allowed',
      'account_suspended',
      'rate_limited',
      'generic',
    ] as const) {
      const notice = failed(failure);
      expect(notice?.kind, failure).toBe('error');
      expect(notice?.action, failure).toBeNull();
      expect(notice?.text.trim(), failure).not.toBe('');
    }
  });

  it('a refusal the banner already says is not said twice', () => {
    expect(presentFailure(fixtures.createWebVideoPaused, t)).toBeNull();
    expect(failed('posting_paused', fixtures.createPaused)).toBeNull();
    // With no banner standing, the refusal is the only place it is said.
    expect(failed('posting_paused')?.text).toBe('Posting is paused for now. Try again later.');
    // Another failure under a banner is still said.
    expect(failed('photos_or_video', fixtures.createPaused)?.text).toBe(
      'Choose up to 10 photos or one video.',
    );
  });
});

describe('the stage buttons', () => {
  it('choose is busy while a pick is under way', () => {
    expect(presentChoose(fixtures.createStart, t)).toEqual({
      label: 'Choose photos or a video',
      disabled: false,
      busy: false,
    });
    expect(presentChoose(fixtures.createPicking, t).busy).toBe(true);
  });

  it('a paused button says why', () => {
    expect(presentChoose(fixtures.createPaused, t)).toEqual({
      label: 'Posting is paused',
      disabled: true,
      busy: false,
    });
    expect(
      presentPost({ ...fixtures.createDetails, flags: fixtures.createPaused.flags }, t),
    ).toEqual({ label: 'Posting is paused', disabled: true });
  });

  it('post waits for the post being sent', () => {
    expect(presentPost(fixtures.createDetails, t)).toEqual({ label: 'Post', disabled: false });
    expect(presentPost(fixtures.createUploadBusy, t)).toEqual({
      label: 'Finish or discard the post being sent',
      disabled: true,
    });
  });
});

describe('tags', () => {
  it('the row counts the chosen tags', () => {
    expect(tagRowValue([], t)).toBeNull();
    expect(tagRowValue(fixtures.createDetailsTags.tags, t)).toBe('3 tags');
    expect(tagRowValue(fixtures.createDetailsTags.tags.slice(0, 1), t)).toBe('1 tag');
  });

  it('an office is its title and its line, an account its name and handle', () => {
    const results = fixtures.createTagPicker.tagPicker.results.map((result) =>
      presentTagResult(result, t, CTX),
    );
    expect(results.map((result) => result.kind)).toEqual(['office', 'office', 'user', 'user']);
    expect(results[1]?.title).toBe('City Council, Ward 3');
    expect(results[1]?.subtitle?.trim()).not.toBe('');
    expect(results[1]?.subtitle).not.toContain('{{');
    expect(results[2]).toMatchObject({
      kind: 'user',
      title: 'Bell Fixture',
      subtitle: '@test_bell',
    });
    // Each row's id is what the view-model toggles.
    const first = fixtures.createTagPicker.tagPicker.results[0];
    expect(results[0]?.id).toBe(first?.kind === 'office' ? first.office.id : null);
  });

  it('a person is their name and the office they hold or run for, where that is known', () => {
    const [, lee] = fixtures.createTagPickerPeople.tagPicker.results;
    if (lee?.kind !== 'person') throw new Error('the second result is a person');
    expect(presentTagResult(lee, t, CTX).subtitle).toBeNull();
    const office = {
      id: '01890000-0000-7000-8000-000000000911',
      slug: 'zz-fixture-wren-county-treasurer',
      title: 'County Treasurer',
      state: 'ZZ',
      jurisdictionName: 'Fixture Wren County',
      retiredAt: null,
    };
    const subtitles = (['holds', 'runs'] as const).map(
      (status) => presentTagResult({ ...lee, office: { office, status } }, t, CTX).subtitle,
    );
    expect(subtitles).toEqual([
      'County Treasurer · Fixture Wren County',
      'Running for County Treasurer · Fixture Wren County',
    ]);
  });

  it('an account with no name is known by its handle alone', () => {
    const user = fixtures.createTagPicker.tagPicker.results[2];
    if (user?.kind !== 'user') throw new Error('the third result is an account');
    expect(presentTagResult({ kind: 'user', user: { ...user.user, name: null } }, t, CTX)).toEqual({
      id: user.user.id,
      kind: 'user',
      title: '@test_bell',
      subtitle: null,
    });
  });
});
