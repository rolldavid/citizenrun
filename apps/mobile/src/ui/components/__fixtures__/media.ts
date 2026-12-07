// The pictures and the clip the media components' fixtures draw: synthetic test patterns in the web
// app's public folder, with no person, place or text in them. The paths load on the web alone, from
// the page's own origin; a phone shows each picture's flat placeholder color. The BlurHash strings
// are fixture values that give three different placeholder colors, and the fourth picture has none.

export const FIXTURE_PHOTO_4X5 = {
  key: 'fixture-photo-4x5',
  url: '/dev-fixtures/photo-4x5.jpg',
  width: 1080,
  height: 1350,
  blurhash: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj',
} as const;

export const FIXTURE_PHOTO_1X1 = {
  key: 'fixture-photo-1x1',
  url: '/dev-fixtures/photo-1x1.jpg',
  width: 1080,
  height: 1080,
  blurhash: 'L6PZfSi_.AyE_3t7t7R**0o#DgR4',
} as const;

export const FIXTURE_PHOTO_16X9 = {
  key: 'fixture-photo-16x9',
  url: '/dev-fixtures/photo-16x9.jpg',
  width: 1280,
  height: 720,
  blurhash: 'LGF5]+Yk^6#M@-5c,1J5@[or[Q6.',
} as const;

export const FIXTURE_PHOTO_9X16 = {
  key: 'fixture-photo-9x16',
  url: '/dev-fixtures/photo-9x16.jpg',
  width: 720,
  height: 1280,
  blurhash: null,
} as const;

export const FIXTURE_CLIP = { key: 'fixture-clip', url: '/dev-fixtures/clip-9x16.webm' } as const;

/** A clip that is not there, for the state of a video that fails to play. */
export const FIXTURE_MISSING_CLIP = {
  key: 'fixture-missing',
  url: 'https://media.example.test/missing.webm',
} as const;
