import type { TFunction } from '@citizenrun/shared';
import { slideWords } from '@citizenrun/shared/slide';
import type { SlideRatio } from '@citizenrun/shared/slide';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import { ScrollView, View } from 'react-native';
import type { ScrollViewInstance, ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import type { CreateMediaItem, StudioSlide } from '@/features/post/view-models/create.types';
import { video } from '@/platform/video';
import { Icon } from '@/ui/components/icon';
import { IconButton } from '@/ui/components/icon-button';
import { PageDots } from '@/ui/components/page-dots';
import { Pressable } from '@/ui/components/pressable';
import { Text } from '@/ui/components/text';
import { useCarouselJumpAnimated } from '@/ui/motion';
import type { useFade } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

import { byKeyboard } from './by-keyboard';
import { KeyLine } from './key-line';
import { designOf, SlidePicture } from './slide-picture';
import { slideHeight } from './studio-layout';

/** The one player of the composer's preview: no feed's video is played by it. */
const PREVIEW_ITEM = 'composer-preview';
/** How long the scrolling must have stopped before a slide counts as the one in view. */
const SETTLE_MS = 80;
const SECOND_MS = 1000;
const MINUTE_S = 60;

/** The length of a video as a clock writes it: 0:42. */
export function clockOf(durationMs: number): string {
  const seconds = Math.max(Math.round(durationMs / SECOND_MS), 0);
  return `${String(Math.floor(seconds / MINUTE_S))}:${String(seconds % MINUTE_S).padStart(2, '0')}`;
}

const CHIP: ViewStyle = {
  position: 'absolute',
  paddingVertical: space.x1,
  paddingHorizontal: space.x2,
  borderRadius: radius.small,
};
const COUNTER: ViewStyle = { ...CHIP, top: size.mediaControlInset, right: size.mediaControlInset };
const LENGTH: ViewStyle = { ...CHIP, bottom: size.mediaControlInset, left: size.mediaControlInset };
// In the room the slides had under it, so the slide stands where it stood while it was made.
const UNDER: ViewStyle = { position: 'absolute' };
const COVER: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };
const LENGTH_SMALL: ViewStyle = { bottom: space.x1, left: space.x1 };
const MUTE_SMALL: ViewStyle = { right: 0, bottom: 0 };
const CENTRE: ViewStyle = { ...COVER, alignItems: 'center', justifyContent: 'center' };
const PLAY: ViewStyle = {
  width: size.playControl,
  height: size.playControl,
  borderRadius: radius.full,
  alignItems: 'center',
  justifyContent: 'center',
};
const MUTE: ViewStyle = {
  position: 'absolute',
  right: size.mediaControlInset,
  bottom: size.mediaControlInset,
};
const PAGER: ViewStyle = {
  position: 'absolute',
  top: 0,
  bottom: 0,
  justifyContent: 'center',
};
// The browser snaps by these two; a phone snaps by the interval the scroller is given.
const SNAPS = { scrollSnapType: 'x mandatory' } as ViewStyle;
// The picture cuts the browser's own outline: the line inside its edge stands for it.
const NO_OUTLINE: ViewStyle = { outlineStyle: 'solid', outlineWidth: 0 };
const SNAP_CELL = { scrollSnapAlign: 'center' } as ViewStyle;

type Base = {
  width: number;
  ratio: SlideRatio;
  /** True on a phone, where it stands beside the caption: it carries no buttons of its own. */
  small: boolean;
  /** The corner of the picture: the one it had while it was made. */
  corner: number;
  /** How what stands round the picture comes in, once the picture is on its way. */
  arrives: ReturnType<typeof useFade>;
  t: TFunction;
};

/** The slides of the post in a row, one in view, as a feed will show them. */
function SlidesPreview({
  slides,
  start,
  width,
  ratio,
  small,
  corner,
  arrives,
  onIndexChange,
  t,
}: Base & {
  slides: readonly StudioSlide[];
  start: number;
  onIndexChange: (index: number) => void;
}): JSX.Element {
  const theme = useTheme();
  const animated = useCarouselJumpAnimated();
  const scroller = useRef<ScrollViewInstance>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [index, setIndex] = useState(start);
  const [keyed, setKeyed] = useState(false);
  const total = slides.length;
  const height = slideHeight(width, ratio);

  const [first] = useState(start * width);
  // Before it is drawn: the slide that was in view is the one that comes.
  useLayoutEffect(() => {
    if (first > 0) scroller.current?.scrollTo({ x: first, y: 0, animated: false });
  }, [first]);
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );

  const show = (next: number): void => {
    const to = Math.min(Math.max(next, 0), total - 1);
    if (to === index) return;
    setIndex(to);
    onIndexChange(to);
  };
  const jump = (next: number): void => {
    scroller.current?.scrollTo({ x: next * width, y: 0, animated });
    if (!animated) show(next);
  };
  const many = total > 1;
  return (
    <View style={{ width, alignItems: 'center' }}>
      <View style={{ width, height, borderRadius: corner, overflow: 'hidden' }}>
        <ScrollView
          ref={scroller}
          horizontal={true}
          showsHorizontalScrollIndicator={false}
          scrollEnabled={many}
          decelerationRate="fast"
          snapToInterval={width}
          scrollEventThrottle={16}
          onScroll={(event) => {
            const { x } = event.nativeEvent.contentOffset;
            if (timer.current !== null) clearTimeout(timer.current);
            timer.current = setTimeout(() => {
              show(Math.round(x / width));
            }, SETTLE_MS);
          }}
          style={[COVER, SNAPS, NO_OUTLINE]}
          tabIndex={0}
          onFocus={(event) => {
            setKeyed(byKeyboard(event.target));
          }}
          onBlur={() => {
            setKeyed(false);
          }}
          testID="post.details-preview-slides"
          role="group"
          aria-label={t('common:ui.media.photoOf', { current: index + 1, total })}
        >
          {slides.map((slide, at) => {
            const words = slideWords(designOf(slide, ratio));
            const label =
              words === null
                ? t('post:studio.previewPhoto', { n: at + 1, total })
                : t('post:studio.previewText', { n: at + 1, total, words });
            return (
              <View
                key={slide.id}
                style={[SNAP_CELL, { width, height, overflow: 'hidden' }]}
                accessible={true}
                role="img"
                aria-label={label}
              >
                <SlidePicture slide={slide} ratio={ratio} width={width} />
              </View>
            );
          })}
        </ScrollView>
        {keyed ? <KeyLine corner={corner} testID="post.details-preview-slides-focus-ring" /> : null}
        {many && !small ? (
          <View
            style={[COUNTER, { backgroundColor: theme.color.mediaControlBg }]}
            pointerEvents="none"
            testID="post.details-preview-counter"
          >
            <Text role="meta" tone="onMedia" tabular={true} hidden={true}>
              {t('common:ui.media.counter', { current: index + 1, total })}
            </Text>
          </View>
        ) : null}
        {many && !small && index > 0 ? (
          <View style={[PAGER, { left: size.mediaControlInset }]} pointerEvents="box-none">
            <IconButton
              icon="back"
              variant="media"
              size="sm"
              label={t('common:ui.carousel.previous')}
              onPress={() => {
                jump(index - 1);
              }}
              testID="post.details-preview-previous"
            />
          </View>
        ) : null}
        {many && !small && index < total - 1 ? (
          <View style={[PAGER, { right: size.mediaControlInset }]} pointerEvents="box-none">
            <IconButton
              icon="chevronRight"
              variant="media"
              size="sm"
              label={t('common:ui.carousel.next')}
              onPress={() => {
                jump(index + 1);
              }}
              testID="post.details-preview-next"
            />
          </View>
        ) : null}
      </View>
      {many ? (
        <Animated.View style={[small ? null : [UNDER, { top: height + space.x3 }], arrives]}>
          <PageDots count={total} index={index} testID="post.details-preview-dots" />
        </Animated.View>
      ) : null}
    </View>
  );
}

/** The video of the post: its first frame, which is its cover, until it is played. */
function VideoPreview({
  item,
  width,
  small,
  corner,
  t,
}: Base & { item: CreateMediaItem }): JSX.Element {
  const theme = useTheme();
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(true);
  const height = slideHeight(width, 'portrait');
  const state = playing ? t('post:studio.playing') : t('post:studio.cover');
  const length = item.durationMs === null ? null : clockOf(item.durationMs);
  return (
    <View style={{ width, height }}>
      <View
        style={[
          COVER,
          { borderRadius: corner, overflow: 'hidden', backgroundColor: theme.color.well },
        ]}
      >
        <video.Surface
          itemId={PREVIEW_ITEM}
          source={{ uri: item.previewUri, cacheKey: PREVIEW_ITEM }}
          muted={muted}
          playing={playing}
          contentFit="contain"
          onAutoplayBlocked={() => {
            setPlaying(false);
          }}
          testID="post.details-preview-video"
        />
        <View style={COVER}>
          <Pressable
            role="button"
            label={playing ? t('common:ui.video.pause') : t('common:ui.video.play')}
            feedback="none"
            radius={corner}
            ringInside={true}
            onPress={() => {
              setPlaying(!playing);
            }}
            testID="post.details-preview-play"
          >
            <View style={{ width, height }}>
              {playing ? null : (
                <View style={CENTRE}>
                  <View style={[PLAY, { backgroundColor: theme.color.mediaControlBg }]}>
                    <Icon name="playFilled" size="standard" tone="onMedia" />
                  </View>
                </View>
              )}
            </View>
          </Pressable>
        </View>
        {small && (playing || length === null) ? null : (
          <View
            style={[
              LENGTH,
              small ? LENGTH_SMALL : null,
              { backgroundColor: theme.color.mediaControlBg },
            ]}
            pointerEvents="none"
          >
            <Text role="meta" tone="onMedia" tabular={true}>
              {length === null
                ? state
                : small
                  ? length
                  : t('post:studio.videoState', { state, length })}
            </Text>
          </View>
        )}
        <View style={[MUTE, small ? MUTE_SMALL : null]}>
          <IconButton
            icon={muted ? 'mute' : 'sound'}
            variant="media"
            size="sm"
            label={muted ? t('common:ui.video.unmute') : t('common:ui.video.mute')}
            onPress={() => {
              setMuted(!muted);
            }}
            testID="post.details-preview-mute"
          />
        </View>
      </View>
    </View>
  );
}

/** C-PostPreview: what is about to be posted, as it will be seen. */
export function PostPreview({
  slides,
  videoItem,
  start,
  onIndexChange,
  ...base
}: Base & {
  slides: readonly StudioSlide[];
  videoItem: CreateMediaItem | null;
  /** The slide shown first: the one that was in view on the stage before. */
  start: number;
  onIndexChange: (index: number) => void;
}): JSX.Element {
  return (
    <View testID="post.details-preview">
      {videoItem === null ? (
        <SlidesPreview {...base} slides={slides} start={start} onIndexChange={onIndexChange} />
      ) : (
        <VideoPreview {...base} item={videoItem} />
      )}
    </View>
  );
}
