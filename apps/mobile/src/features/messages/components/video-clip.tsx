import { Suspense, useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { video } from '@/platform/video';
import { averageColor } from '@/ui/blurhash-color';
import { Icon } from '@/ui/components/icon';
import { MediaImage } from '@/ui/components/media-tap-layer';
import { Pressable } from '@/ui/components/pressable';
import { Text } from '@/ui/components/text';
import { mediaShape } from '@/ui/media-shape';
import { motion, useReducedMotion } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space } from '@/ui/tokens';

import type {
  AttachmentAccess,
  ChatAttachment,
  LocalAttachment,
} from '../view-models/thread.types';

import { endClip, failClip, pauseClip, pressClip, showClip, useClip } from './clips';
import { useInboxT } from './inbox-t';
import { clipLength } from './present-attachment';

const BOX: ViewStyle = {
  width: '100%',
  borderRadius: radius.none,
  borderWidth: rule.hairline,
  overflow: 'hidden',
};
// Typed by what it holds: the same box is the style of a view and of an image.
const FILL = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } as const;
const MIDDLE: ViewStyle = { ...FILL, alignItems: 'center', justifyContent: 'center' };
const PLAY: ViewStyle = {
  width: size.playControl,
  height: size.playControl,
  borderRadius: radius.small,
  alignItems: 'center',
  justifyContent: 'center',
};
// At the foot of the picture, clear of its edges.
const SAID: ViewStyle = {
  position: 'absolute',
  left: space.x2,
  right: space.x2,
  bottom: space.x2,
  alignItems: 'flex-start',
};
const CHIP: ViewStyle = {
  paddingVertical: space.x1,
  paddingHorizontal: space.x2,
  borderRadius: radius.small,
};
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
const UNSAID = {
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

/** So many addresses are asked for: one that has ended is replaced once. */
const ROUNDS_MOST = 2;

/** The video over its still, from the press until it is over, stopped or out of view. */
function Playing({
  clipKey,
  attachmentId,
  localUri,
  paused,
  muted,
  onSound,
  onAskVideo,
}: {
  clipKey: string;
  attachmentId: string;
  localUri: string | null;
  paused: boolean;
  muted: boolean;
  /** Turns the sound on. */
  onSound: () => void;
  onAskVideo: AttachmentAccess['onAskVideo'];
}): JSX.Element | null {
  const [{ url, round }, setPlay] = useState<{ url: string | null; round: number }>({
    url: localUri,
    round: 1,
  });
  // Whoever plays a video wants to hear it. Leaving the app turns the sound off again.
  const sound = useRef(onSound);
  useEffect(() => {
    sound.current();
  }, []);
  const waits = url === null;
  useEffect(() => {
    if (!waits) return undefined;
    let isHere = true;
    void onAskVideo(attachmentId).then((address) => {
      if (!isHere) return;
      if (address === null) failClip(clipKey);
      else setPlay((before) => ({ ...before, url: address }));
    });
    return () => {
      isHere = false;
    };
  }, [waits, onAskVideo, attachmentId, clipKey]);
  if (url === null) return null;
  return (
    <video.Surface
      key={round}
      itemId={clipKey}
      source={{ uri: url, cacheKey: null }}
      muted={muted}
      playing={!paused}
      contentFit="contain"
      onFirstFrame={() => {
        showClip(clipKey);
      }}
      onEnd={() => {
        endClip(clipKey);
      }}
      onError={() => {
        // Its address may have ended meanwhile. What the device holds itself does not get better.
        if (localUri !== null || round >= ROUNDS_MOST) failClip(clipKey);
        else setPlay({ url: null, round: round + 1 });
      }}
      // The browser wants another press before it plays.
      onAutoplayBlocked={() => {
        pauseClip(clipKey);
      }}
      testID="messages.video-surface"
    />
  );
}

/**
 * A video in a message: its still in its own shape, with a block that plays it. It plays in its place,
 * with sound, once, and one at a time; a press stops it and goes on. Nothing around it moves.
 */
export function VideoClip({
  clipKey,
  attachment,
  local,
  posterUrl,
  name,
  onAskVideo,
  onBrokenPoster,
}: {
  clipKey: string;
  attachment: ChatAttachment;
  local: LocalAttachment | null;
  posterUrl: string | null;
  /** What a screen reader calls it: whose it is and how long. */
  name: string;
  onAskVideo: AttachmentAccess['onAskVideo'];
  onBrokenPoster: () => void;
}): JSX.Element {
  const theme = useTheme();
  const { t } = useInboxT();
  const reduced = useReducedMotion();
  const sound = video.useMuted();
  const clip = useClip(clipKey);
  const isOn = clip !== null && clip.state !== 'failed';
  const plays = clip?.state === 'playing';
  const shown = clip?.shown === true;
  const length = clipLength(attachment.durationMs);
  const { aspectRatio } = mediaShape(attachment.width, attachment.height);
  const said =
    clip?.state === 'failed'
      ? t('messages:video.failed')
      : plays && !shown
        ? t('common:ui.loading')
        : length;
  return (
    <View
      style={[
        BOX,
        {
          aspectRatio,
          borderColor: theme.color.ruleSoft,
          backgroundColor: averageColor(attachment.blurhash) ?? theme.color.well,
        },
      ]}
      testID="messages.video"
    >
      <Pressable
        role="button"
        label={`${plays ? t('messages:attachment.pause') : t('common:ui.video.play')}. ${name}`}
        onPress={() => {
          pressClip(clipKey);
        }}
        feedback="none"
        radius={radius.none}
        ringInside={true}
        testID="messages.video-play"
      >
        <View style={{ aspectRatio }}>
          <View style={FILL} {...UNSAID}>
            {posterUrl === null ? null : (
              <Suspense fallback={null}>
                <MediaImage
                  source={{ uri: posterUrl }}
                  recyclingKey={attachment.id}
                  contentFit="cover"
                  transition={reduced ? motion.duration.fade : motion.duration.photoFade}
                  cachePolicy="memory"
                  alt=""
                  accessibilityLabel=""
                  style={FILL}
                  onError={() => {
                    onBrokenPoster();
                  }}
                />
              </Suspense>
            )}
          </View>
          {isOn ? (
            <View style={FILL} pointerEvents="none">
              <Playing
                clipKey={clipKey}
                attachmentId={attachment.id}
                localUri={local?.uri ?? null}
                paused={!plays}
                muted={sound.muted}
                onSound={() => {
                  sound.setMuted(false);
                }}
                onAskVideo={onAskVideo}
              />
            </View>
          ) : null}
          {plays ? null : (
            <View style={MIDDLE}>
              <View style={[PLAY, { backgroundColor: theme.color.mediaControlBg }]}>
                <Icon name="play" tone="onMedia" />
              </View>
            </View>
          )}
          {said === null || shown ? null : (
            <View style={SAID}>
              <View style={[CHIP, { backgroundColor: theme.color.mediaControlBg }]}>
                <Text role="meta" tone="onMedia" tabular={true} testID="messages.video-said">
                  {said}
                </Text>
              </View>
            </View>
          )}
        </View>
      </Pressable>
      {shown ? (
        <View style={MUTE_PLACE}>
          <Pressable
            role="button"
            label={sound.muted ? t('common:ui.video.unmute') : t('common:ui.video.mute')}
            drawn={{ width: size.mediaControl, height: size.mediaControl }}
            radius={radius.full}
            onPress={() => {
              sound.setMuted(!sound.muted);
            }}
            testID="messages.video-mute"
          >
            <View style={[MUTE, { backgroundColor: theme.color.mediaControlBg }]}>
              <Icon name={sound.muted ? 'mute' : 'sound'} size="medium" tone="onMedia" />
            </View>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}
