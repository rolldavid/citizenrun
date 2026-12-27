import { SceneDrawing } from '@citizenrun/cards/slide';
import type { TFunction } from '@citizenrun/shared';
import type { SlideBackgroundId, SlideBox, SlideFontId } from '@citizenrun/shared/slide';
import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import type { PostStudioViewModel } from '@/features/post/view-models/create.types';
import { newStudioBox } from '@/features/post/view-models/slide-draft';
import { Icon } from '@/ui/components/icon';
import { Pressable } from '@/ui/components/pressable';
import { Text } from '@/ui/components/text';
import { elevationStyle } from '@/ui/elevation';
import { usePulse } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { opacity, radius, rule, size, space, z } from '@/ui/tokens';

import type { CaptureMode } from '../create-notice';
import { isPaused, presentChoose } from '../present-create';
import { SlidePicture } from './slide-picture';
import { backgroundName, fontName } from './studio-words';

// The fan of the start card, in points of its own box.
const FAN = {
  width: 300,
  height: 210,
  tile: 136,
  middleTop: 8,
  sideTop: 30,
  sideLeft: 6,
  turn: 12,
};
/** On a phone the card is narrower, and so is its fan. */
const FAN_SMALL = 0.72;

const TILE: ViewStyle = { position: 'absolute', overflow: 'hidden', borderRadius: radius.tile };
const PLAY_PLACE: ViewStyle = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  alignItems: 'center',
  justifyContent: 'center',
};
const PLAY: ViewStyle = {
  width: size.mediaControl,
  height: size.mediaControl,
  borderRadius: radius.full,
  alignItems: 'center',
  justifyContent: 'center',
};

/** Three small posts fanned out: a photo, a video and words. It says nothing to a screen reader. */
function Fan({ small, t }: { small: boolean; t: TFunction }): JSX.Element {
  const theme = useTheme();
  const k = small ? FAN_SMALL : 1;
  const width = Math.round(FAN.tile * k);
  const words = newStudioBox('fan', 'dusk', {
    text: t('post:studio.fanSample'),
    font: 'anton',
    scale: 4,
  });
  const place = (left: number, top: number, turn: number): ViewStyle => ({
    left: Math.round(left * k),
    top: Math.round(top * k),
    transform: [{ rotate: `${String(turn)}deg` }],
    ...elevationStyle(theme.name, 'raised'),
  });
  return (
    <View
      style={{ width: Math.round(FAN.width * k), height: Math.round(FAN.height * k) }}
      pointerEvents="none"
      aria-hidden={true}
      accessibilityElementsHidden={true}
      importantForAccessibility="no-hide-descendants"
    >
      <View style={[TILE, place(FAN.sideLeft, FAN.sideTop, -FAN.turn)]}>
        <SceneDrawing scene="hall" width={width} />
      </View>
      <View style={[TILE, place(FAN.width - FAN.tile - FAN.sideLeft, FAN.sideTop, FAN.turn)]}>
        <SceneDrawing scene="mill" width={width} />
        <View style={PLAY_PLACE}>
          <View style={[PLAY, { backgroundColor: theme.color.mediaControlBg }]}>
            <Icon name="playFilled" size="small" tone="onMedia" />
          </View>
        </View>
      </View>
      <View style={[TILE, place((FAN.width - FAN.tile) / 2, FAN.middleTop, 0)]}>
        <SlidePicture
          slide={{ id: 'fan', kind: 'text', background: 'dusk', boxes: [words] }}
          ratio="portrait"
          width={width}
        />
      </View>
    </View>
  );
}

const CARD: ViewStyle = {
  alignItems: 'center',
  justifyContent: 'center',
  borderRadius: radius.card,
  borderWidth: rule.hairline,
  overflow: 'hidden',
};
const ROW: ViewStyle = { flex: 1, flexDirection: 'row', gap: space.x2, minHeight: 0 };
const WIDE: ViewStyle = { flex: 1, minWidth: 0 };
// Drawn as the app's own button is: the whole card is what is pressed.
const PILL: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x2,
  maxWidth: '100%',
  minHeight: size.target,
  borderRadius: radius.control,
  paddingVertical: space.x2,
  paddingHorizontal: space.x4,
};
const PILL_WORDS: ViewStyle = { flexShrink: 1 };
const CAMERA: ViewStyle = { width: size.studioPreview, gap: space.x2 };
const CAMERA_CARD: ViewStyle = { ...CARD, flex: 1, gap: space.x2, padding: space.x2 };

export type StartCardProps = {
  vm: PostStudioViewModel;
  /** The least height of the card. It takes what its place has to spare. */
  least: number;
  /** True where the drawing has the room to stand at its full size. */
  large: boolean;
  onMode: (mode: CaptureMode) => void;
  t: TFunction;
};

/** The words of the one thing to press, as a button of the app is drawn. */
function Choose({ choose }: { choose: ReturnType<typeof presentChoose> }): JSX.Element {
  const theme = useTheme();
  const { label, disabled, busy } = choose;
  const pulse = usePulse(busy, 'held');
  const tone = disabled ? 'disabled' : 'onBrand';
  return (
    <Animated.View
      style={[
        PILL,
        { backgroundColor: disabled ? theme.color.disabledBg : theme.color.brand },
        pulse,
      ]}
    >
      <Icon name="image" size="medium" tone={tone} />
      <View style={PILL_WORDS}>
        <Text role="label" tone={tone}>
          {label}
        </Text>
      </View>
    </Animated.View>
  );
}

/**
 * C-StartCard: where photos or a video come from. The whole card opens the chooser, and the camera
 * stands beside it where there is one. A file can be dropped anywhere, not only here.
 */
export function StartCard({ vm, least, large, onMode, t }: StartCardProps): JSX.Element {
  const theme = useTheme();
  const choose = presentChoose(vm, t);
  const capture = vm.capabilities.capture && !isPaused(vm.flags);
  const edge = { borderColor: theme.color.ruleSoft, backgroundColor: theme.color.surface };
  const cameras = [
    {
      mode: 'photo',
      icon: 'camera',
      label: t('post:create.takePhoto'),
      word: t('post:create.capturePhoto'),
      testID: 'post.capture',
    },
    {
      mode: 'video',
      icon: 'play',
      label: t('post:create.takeVideo'),
      word: t('post:create.captureVideo'),
      testID: 'post.capture-video',
    },
  ] as const;
  return (
    <View style={[ROW, { minHeight: least }]} testID="post.start-card">
      <View style={WIDE}>
        <Pressable
          role="button"
          label={choose.label}
          radius={radius.card}
          stretch={true}
          disabled={choose.disabled}
          state={{ busy: choose.busy }}
          // The press itself opens the chooser: a browser opens one for nothing later than that.
          onPress={vm.onChoose}
          testID="post.file-input"
        >
          {({ hovered }) => (
            <View
              style={[
                CARD,
                edge,
                hovered && !choose.disabled ? { borderColor: theme.color.rule } : null,
                { flex: 1, gap: large ? space.x6 : space.x4, padding: space.x4 },
              ]}
            >
              <Fan small={!large} t={t} />
              {vm.capabilities.drop && vm.presentation === 'dialog' && !choose.disabled ? (
                <Text role="heading" align="center">
                  {t('post:create.dropTitle')}
                </Text>
              ) : null}
              <Choose choose={choose} />
            </View>
          )}
        </Pressable>
      </View>
      {capture ? (
        <View style={CAMERA}>
          {cameras.map(({ mode, icon, label, word, testID }) => (
            <View key={mode} style={WIDE}>
              <Pressable
                role="button"
                label={label}
                radius={radius.card}
                stretch={true}
                onPress={() => {
                  onMode(mode);
                  vm.onCapture(mode);
                }}
                testID={testID}
              >
                <View style={[CAMERA_CARD, edge]}>
                  <Icon name={icon} size="standard" />
                  <Text role="label" align="center">
                    {word}
                  </Text>
                </View>
              </Pressable>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

type Starter = {
  background: SlideBackgroundId;
  font: SlideFontId;
  look: Partial<SlideBox>;
  words: (t: TFunction) => string;
};

/** Narrow enough that a sample of two parts stands on two lines. */
const NARROW = 640;

const STARTERS: readonly Starter[] = [
  {
    background: 'daybreak',
    font: 'jakarta-bold',
    look: { scale: 1.8 },
    words: (t) => t('post:studio.starter.bigNews'),
  },
  {
    background: 'dawn',
    font: 'zilla-slab',
    look: { scale: 1.9, wrap: NARROW },
    words: (t) => t('post:studio.starter.vote'),
  },
  {
    background: 'ink',
    font: 'anton',
    look: { scale: 2.4, tone: 'sun' },
    words: (t) => t('post:studio.starter.showUp'),
  },
  {
    background: 'lilac',
    font: 'instrument-serif',
    look: { scale: 2.1, tone: 'violet' },
    words: (t) => t('post:studio.starter.thought'),
  },
  {
    background: 'sun',
    font: 'space-mono',
    look: { scale: 1.7, wrap: NARROW },
    words: (t) => t('post:studio.starter.note'),
  },
  {
    background: 'plum',
    font: 'caveat-brush',
    look: { scale: 2.2 },
    words: (t) => t('post:studio.starter.thanks'),
  },
];

const TILE_EDGE: ViewStyle = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  borderWidth: rule.hairline,
};

/** C-StarterTile, six times: a press opens a slide with that background, ready to be written on. */
export function Starters({
  vm,
  width,
  columns,
  gap,
  t,
}: {
  vm: PostStudioViewModel;
  /** The room there is. */
  width: number;
  columns: number;
  gap: number;
  t: TFunction;
}): JSX.Element {
  const theme = useTheme();
  const tile = Math.floor((width - (columns - 1) * gap) / columns);
  const corner = radius.row;
  const paused = isPaused(vm.flags);
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap }} testID="post.starter">
      {STARTERS.map(({ background, font, look, words }, index) => (
        <Pressable
          key={background}
          role="button"
          label={t('post:studio.starterLabel', {
            background: backgroundName(background, t),
            font: fontName(font, t),
            words: words(t),
          })}
          radius={corner}
          disabled={paused}
          onPress={() => {
            vm.studio.onStartText(background, font);
          }}
          picture={
            <View style={[{ borderRadius: corner }, elevationStyle(theme.name, 'raised')]}>
              <View style={{ borderRadius: corner, overflow: 'hidden' }}>
                <SlidePicture
                  slide={{
                    id: background,
                    kind: 'text',
                    background,
                    boxes: [
                      newStudioBox(background, background, { font, ...look, text: words(t) }),
                    ],
                  }}
                  ratio="portrait"
                  width={tile}
                />
                <View
                  style={[TILE_EDGE, { borderRadius: corner, borderColor: theme.color.ruleSoft }]}
                />
              </View>
            </View>
          }
          testID={`post.starter-${String(index + 1)}`}
        />
      ))}
    </View>
  );
}

const DROP: ViewStyle = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  zIndex: z.sticky,
  alignItems: 'center',
  justifyContent: 'center',
};
const DROP_GROUND: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };
const DROP_PILL: ViewStyle = {
  borderRadius: radius.full,
  paddingVertical: space.x3,
  paddingHorizontal: space.x6,
};

/** C-DropOverlay: over the whole of Create while a file is held over the window. */
export function DropOverlay({ corner, t }: { corner: number; t: TFunction }): JSX.Element {
  const theme = useTheme();
  return (
    <View style={DROP} pointerEvents="none" role="status" testID="post.drop-overlay">
      <View
        style={[DROP_GROUND, { backgroundColor: theme.color.surface, opacity: opacity.studioDrop }]}
      />
      <View
        style={[
          DROP_GROUND,
          {
            margin: space.x2,
            borderRadius: Math.max(corner - space.x2, 0),
            borderWidth: rule.focus,
            borderColor: theme.color.text,
          },
        ]}
      />
      <View style={[DROP_PILL, { backgroundColor: theme.color.inverseBg }]}>
        <Text role="bodyStrong" tone="inverse">
          {t('post:studio.dropToAdd')}
        </Text>
      </View>
    </View>
  );
}

const STARTS: ViewStyle = { gap: space.x3 };

/** The words before the starters, and the starters. */
export function StarterSection({
  children,
  t,
}: {
  children: ReactNode;
  t: TFunction;
}): JSX.Element {
  return (
    <View style={STARTS}>
      <Text role="label" tone="secondary" heading={2}>
        {t('post:studio.startWords')}
      </Text>
      {children}
    </View>
  );
}
