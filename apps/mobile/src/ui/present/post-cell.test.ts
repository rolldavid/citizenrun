import { createI18n } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import {
  FIXTURE_POST_ID,
  fixturePhotoMedia,
  fixturePost,
  fixtureUser,
  fixtureVideoMedia,
} from '@/lib/view-models/__fixtures__/social';

import { presentPostCell } from './post-cell';

// The typed t accepts catalog keys only; the presenter passes each key as a plain string.
const t = createI18n().getFixedT('en') as unknown as TFunction;

const HREF = `/p/${FIXTURE_POST_ID}`;

describe('presentPostCell', () => {
  it("a post cell uses the 320-wide image and the author's alt", () => {
    const photo = fixturePhotoMedia(0);
    const cell = presentPostCell(
      { post: fixturePost({ media: [photo], mediaCount: 1 }), href: HREF },
      t,
    );
    // The first photo's small copy, with the photo's own color while it loads.
    expect(photo.display.thumb?.width).toBe(320);
    expect(cell).toEqual({
      kind: 'photo',
      id: FIXTURE_POST_ID,
      image: {
        key: 'fixture-photo-4x5-thumb',
        url: photo.display.thumb?.url,
        blurhash: photo.display.blurhash,
      },
      alt: 'Photo by Ames Fixture',
      href: HREF,
    });
    // Nothing but the picture, its name and its address: no count, no badge.
    expect(Object.keys(cell).sort()).toEqual(['alt', 'href', 'id', 'image', 'kind']);
  });

  it('an author with no name is named by the handle', () => {
    const cell = presentPostCell(
      { post: fixturePost({ author: fixtureUser({ name: null }) }), href: HREF },
      t,
    );
    expect(cell.alt).toBe('Photo by @test_ames');
  });

  it('marks a post of several slides and a video, and says the words on a slide', () => {
    const cellOf = (
      over: Parameters<typeof fixturePost>[0],
    ): ReturnType<typeof presentPostCell> => {
      const post = fixturePost(over);
      return presentPostCell({ post, href: `/p/${post.id}` }, t);
    };
    const first = { ...fixturePhotoMedia(0), description: 'Vote Tuesday' };
    const slides = cellOf({ media: [first, fixturePhotoMedia(1)], mediaCount: 2 });
    expect(slides.mark).toBe('slides');
    expect(slides.alt).toBe('Vote Tuesday');
    expect(cellOf({ media: [first], mediaCount: 1 })).not.toHaveProperty('mark');
    expect(cellOf({ media: [fixtureVideoMedia()], mediaCount: 1 }).mark).toBe('video');
  });

  it('a video cell uses its poster', () => {
    const video = fixtureVideoMedia();
    const cell = presentPostCell({ post: fixturePost({ media: [video] }), href: HREF }, t);
    // The small copy of a video is its poster's, never the clip.
    expect(cell.image).toEqual({
      key: 'fixture-photo-9x16-thumb',
      url: '/dev-fixtures/photo-9x16.jpg',
      blurhash: video.display.blurhash,
    });
    expect(cell.image.url).not.toContain('.webm');
    expect(cell.alt).toBe('Video by Ames Fixture');

    // With no small copy the poster itself is drawn, still not the clip.
    const bare = presentPostCell(
      {
        post: fixturePost({
          media: [{ ...video, display: { ...video.display, thumb: null } }],
        }),
        href: HREF,
      },
      t,
    );
    expect(bare.image.key).toBe('fixture-photo-9x16');
    expect(bare.image.url).toBe('/dev-fixtures/photo-9x16.jpg');
  });

  it('a photo with no small copy is drawn as it is', () => {
    const photo = fixturePhotoMedia(2);
    const cell = presentPostCell(
      {
        post: fixturePost({ media: [{ ...photo, display: { ...photo.display, thumb: null } }] }),
        href: HREF,
      },
      t,
    );
    expect(cell.image).toEqual({
      key: photo.display.key,
      url: photo.display.url,
      blurhash: photo.display.blurhash,
    });
  });

  it('a post with no finished media draws no picture', () => {
    const cell = presentPostCell(
      { post: fixturePost({ media: [], mediaCount: 1, status: 'processing' }), href: HREF },
      t,
    );
    expect(cell.image).toEqual({ key: FIXTURE_POST_ID, url: '', blurhash: null });
    expect(cell.alt).toBe('Photo by Ames Fixture');
    expect(cell.href).toBe(HREF);
  });
});
