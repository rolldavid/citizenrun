import { useRecyclingState } from '@shopify/flash-list';
import { Suspense, useContext } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { video } from '@/platform/video';
import { averageColor } from '@/ui/blurhash-color';
import { focusRingStyle } from '@/ui/focus';
import { motion, useReducedMotion, useVideoAutoplayAllowed } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space } from '@/ui/tokens';

import { Icon } from './icon';
import { MediaBoxContext, MediaImage, MediaTapLayer } from './media-tap-layer';
import { Pressable } from './pressable';
import { Text } from './text';

export type VideoPlayerProps = {
  poster: { key: string; url: string; blurhash: string | null };
  source: { key: string; url: string };
  /** The length of the video; never drawn. */
  durationMs: number | null;
  /** True for the one cell its list reports as in view once scrolling has settled. */
  active: boolean;
  autoplay: boolean;
  /** The app-wide mute state, which the feature's view layer holds. */
  muted: boolean;
  onToggleMute: () => void;
  /** The accessible name of the box: a translated sentence that names the author. */
  alt: string;
  testID: string;
};

/** What one cell remembers of its video while it is the active one. */
type Playback = {
  /** The person asked for playback with a press. */
  playRequested: boolean;
  /** The person paused the video with a press. */
  pausedByUser: boolean;
  /** The browser refused to start playback. */
  blocked: boolean;
  failed: boolean;
  /** Counts the presses after a failure: each one mounts the player view again. */
  retry: number;
  /** The player view has drawn its first frame, so the poster is no longer needed. */
  firstFrame: boolean;
};

const AT_REST: Playback = {
  playRequested: false,
  pausedByUser: false,
  blocked: false,
  failed: false,
  retry: 0,
  firstFrame: false,
};

/** 4:5, the shape of the shared box. */
const BOX_RATIO = 4 / 5;

// The cell is cut at its own square edges: nothing of a video shows outside its box.
const ROOT: ViewStyle = { width: '100%', aspectRatio: BOX_RATIO, overflow: 'hidden' };
const FILL: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };
// Typed by what it holds: the same box is the style of a view and of an image.
const COVER = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } as const;
// The box cuts what leaves it, and the layer that plays and pauses fills the box: the ring of that
// layer is drawn inside the box's edge, with the ring's gap between the two.
const RING_INSET = -(rule.focus + rule.focusGap);
const MUTE_PLACE: ViewStyle = {
  position: 'absolute',
  right: size.mediaControlInset,
  bottom: size.mediaControlInset,
};
const MUTE: ViewStyle = {
  width: size.mediaControl,
  height: size.mediaControl,
  borderRadius: radius.full,
  alignItems: 'center',
  justifyContent: 'center',
};
// The play block stands at the middle of the box; the room around it takes no press.
const PLAY_PLACE: ViewStyle = { ...FILL, alignItems: 'center', justifyContent: 'center' };
const PLAY: ViewStyle = {
  width: size.playControl,
  height: size.playControl,
  borderRadius: radius.small,
  alignItems: 'center',
  justifyContent: 'center',
};
// The failure line starts at the bottom left and wraps inside the box, clear of its edges.
const FAILED_PLACE: ViewStyle = {
  position: 'absolute',
  left: size.mediaControlInset,
  right: size.mediaControlInset,
  bottom: size.mediaControlInset,
  alignItems: 'flex-start',
};
const FAILED: ViewStyle = {
  paddingVertical: space.x1,
  paddingHorizontal: space.x2,
  borderRadius: radius.small,
};

/**
 * C-VideoPlayer: one video in the shared 4:5 box. Every cell shows its poster as a photo does; the
 * player view is mounted over it only in the active cell and released when the cell leaves. Neither
 * is ever cropped by the box. Two controls may stand on the video, the mute button and, when the
 * video does not play by itself, the play block; a video that fails keeps its poster and says so.
 * There is no scrubber, no time label and no fullscreen button, and nothing around it animates.
 */
export function VideoPlayer({
  poster,
  source,
  active,
  autoplay,
  muted,
  onToggleMute,
  alt,
  testID,
}: VideoPlayerProps): JSX.Element {
  const theme = useTheme();
  const { t } = useTranslation('common');
  const autoplayAllowed = useVideoAutoplayAllowed();
  const reduced = useReducedMotion();
  // Per-item state in a recycled cell (D-178): another video starts at rest, and so does this one
  // each time it stops being the active cell.
  const [playback, setPlayback] = useRecyclingState<Playback>(AT_REST, [source.key, active]);
  const { playRequested, pausedByUser, blocked, failed, retry, firstFrame } = playback;
  // The layer that plays and pauses has the focus. Nothing a list lays out depends on it.
  const [layerFocused, setLayerFocused] = useRecyclingState(false, [source.key]);

  /** Changes what the cell remembers. Nothing a list lays out depends on it. */
  const change = (next: Partial<Playback>): void => {
    setPlayback((before) => ({ ...before, ...next }), true);
  };

  // Autoplay is off when the system asks for reduced motion and when the browser refused it.
  const autoplayOn = autoplay && autoplayAllowed && !blocked;
  const wantsPlay = active && !failed && (autoplayOn ? !pausedByUser : playRequested);
  const surfaceMounted = active && !failed;

  /** A press on the video itself, where the box has no address: play and pause. */
  const togglePlay = (): void => {
    change(
      wantsPlay
        ? { pausedByUser: true, playRequested: false }
        : { playRequested: true, pausedByUser: false },
    );
  };

  /** A press on the play block: playback starts, and after a failure the player view mounts once more. */
  const play = (): void => {
    change(
      failed
        ? { failed: false, retry: retry + 1, playRequested: true, pausedByUser: false }
        : { playRequested: true, pausedByUser: false, blocked: false },
    );
  };

  const ground = averageColor(poster.blurhash) ?? theme.color.well;

  const { corner = radius.none } = useContext(MediaBoxContext);
  return (
    <View
      style={[ROOT, { backgroundColor: ground }, corner > 0 ? { borderRadius: corner } : null]}
      testID={testID}
    >
      <MediaTapLayer
        label={alt}
        onSingle={togglePlay}
        onFocusChange={(focused) => {
          setLayerFocused(focused, true);
        }}
        testID={`${testID}-media`}
      >
        {firstFrame ? null : (
          // The poster reaches no screen reader: the box says its name.
          <View
            style={FILL}
            aria-hidden={true}
            accessibilityElementsHidden={true}
            importantForAccessibility="no-hide-descendants"
          >
            <Suspense fallback={null}>
              <MediaImage
                source={{ uri: poster.url }}
                recyclingKey={poster.key}
                contentFit="contain"
                // MO-loading: the poster fades in over its flat color, and under reduced motion too.
                transition={reduced ? motion.duration.fade : motion.duration.photoFade}
                alt=""
                accessibilityLabel=""
                style={COVER}
              />
            </Suspense>
          </View>
        )}
        {surfaceMounted ? (
          <View style={FILL}>
            <video.Surface
              key={retry}
              itemId={source.key}
              source={{ uri: source.url, cacheKey: source.key }}
              muted={muted}
              playing={wantsPlay}
              contentFit="contain"
              onFirstFrame={() => {
                change({ firstFrame: true });
              }}
              onError={() => {
                // The player view goes and the poster comes back.
                change({ failed: true, firstFrame: false });
              }}
              onAutoplayBlocked={() => {
                change({ blocked: true });
              }}
              testID={`${testID}-surface`}
            />
          </View>
        ) : null}
      </MediaTapLayer>
      {layerFocused ? (
        // Over the video and under its controls; it takes no press and no screen reader meets it.
        <View
          style={[
            FILL,
            focusRingStyle(theme, Math.max(corner, radius.small)),
            { outlineOffset: RING_INSET },
          ]}
          pointerEvents="none"
          aria-hidden={true}
          accessibilityElementsHidden={true}
          importantForAccessibility="no-hide-descendants"
          testID={`${testID}-focus-ring`}
        />
      ) : null}
      {surfaceMounted ? (
        <View style={MUTE_PLACE}>
          <Pressable
            role="button"
            label={muted ? t('ui.video.unmute') : t('ui.video.mute')}
            drawn={{ width: size.mediaControl, height: size.mediaControl }}
            radius={radius.full}
            onPress={onToggleMute}
            testID={`${testID}-mute`}
          >
            <View style={[MUTE, { backgroundColor: theme.color.mediaControlBg }]}>
              <Icon name={muted ? 'mute' : 'sound'} size="medium" tone="onMedia" />
            </View>
          </Pressable>
        </View>
      ) : null}
      {active && !wantsPlay ? (
        <View style={PLAY_PLACE} pointerEvents="box-none">
          <Pressable
            role="button"
            label={t('ui.video.play')}
            radius={radius.small}
            onPress={play}
            testID={`${testID}-play`}
          >
            <View style={[PLAY, { backgroundColor: theme.color.mediaControlBg }]}>
              <Icon name="play" size="standard" tone="onMedia" />
            </View>
          </Pressable>
        </View>
      ) : null}
      {failed ? (
        <View style={FAILED_PLACE} pointerEvents="box-none">
          <View
            style={[FAILED, { backgroundColor: theme.color.mediaControlBg }]}
            role="alert"
            testID={`${testID}-failed`}
          >
            <Text role="caption" tone="onMedia">
              {t('device.video.failed')}
            </Text>
          </View>
        </View>
      ) : null}
    </View>
  );
}
