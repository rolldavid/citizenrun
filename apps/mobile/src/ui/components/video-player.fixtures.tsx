import type { ColorToken } from '@/ui/tokens';

import {
  FIXTURE_CLIP,
  FIXTURE_MISSING_CLIP,
  FIXTURE_PHOTO_16X9,
  FIXTURE_PHOTO_9X16,
} from './__fixtures__/media';
import type { InteractionPreviewState } from './pressable';
import type { VideoPlayerProps } from './video-player';

const toggleMute = (): void => undefined;

// Dana Okafor is one of the invented people of the reference mockups.
const ALT = 'Video by Dana Okafor';

/** The poster of the fixture clip: its key, its address and its placeholder. */
function poster(picture: { key: string; url: string; blurhash: string | null }): {
  key: string;
  url: string;
  blurhash: string | null;
} {
  return { key: picture.key, url: picture.url, blurhash: picture.blurhash };
}

/** The active cell of a list, playing by itself with the sound off. */
const ACTIVE_AUTOPLAY = {
  poster: poster(FIXTURE_PHOTO_9X16),
  source: FIXTURE_CLIP,
  durationMs: 4000,
  active: true,
  autoplay: true,
  muted: true,
  onToggleMute: toggleMute,
  alt: ALT,
} as const;

export const STATES = {
  // A cell that is not the active one: its poster and nothing else.
  inactive: { ...ACTIVE_AUTOPLAY, active: false, testID: 'gallery.video-player-inactive' },
  activeAutoplay: { ...ACTIVE_AUTOPLAY, testID: 'gallery.video-player-active-autoplay' },
  activeSoundOn: {
    ...ACTIVE_AUTOPLAY,
    muted: false,
    testID: 'gallery.video-player-active-sound-on',
  },
  // Autoplay off: the play block, until it is pressed.
  autoplayOff: {
    ...ACTIVE_AUTOPLAY,
    autoplay: false,
    testID: 'gallery.video-player-autoplay-off',
  },
  // A clip that is not there: the failure line and the play block, after the error.
  failedSource: {
    ...ACTIVE_AUTOPLAY,
    source: FIXTURE_MISSING_CLIP,
    testID: 'gallery.video-player-failed-source',
  },
  // A wide poster stands whole in the box, with the ground above and below it.
  landscape: {
    ...ACTIVE_AUTOPLAY,
    poster: poster(FIXTURE_PHOTO_16X9),
    testID: 'gallery.video-player-landscape',
  },
  unknownDuration: {
    ...ACTIVE_AUTOPLAY,
    durationMs: null,
    testID: 'gallery.video-player-unknown-duration',
  },
} as const satisfies Readonly<Record<string, VideoPlayerProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
