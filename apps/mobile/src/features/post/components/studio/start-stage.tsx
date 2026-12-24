import { SceneDrawing } from '@citizenrun/cards/slide';
import type { TFunction } from '@citizenrun/shared';
import type { SlideBackgroundId, SlideBox, SlideFontId } from '@citizenrun/shared/slide';
import { useRef, useState } from 'react';
import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';

import type { PostStudioViewModel } from '@/features/post/view-models/create.types';
import { newStudioBox } from '@/features/post/view-models/slide-draft';
import { Button } from '@/ui/components/button';
import { Icon } from '@/ui/components/icon';
import { Menu } from '@/ui/components/menu';
import { Pressable } from '@/ui/components/pressable';
import { Text } from '@/ui/components/text';
import { elevationStyle } from '@/ui/elevation';
import { useTheme } from '@/ui/theme';
import { opacity, radius, rule, size, space, z } from '@/ui/tokens';

import { isPaused, presentChoose } from '../present-create';
import { SlidePicture } from './slide-picture';
import { backgroundName, fontName } from './studio-words';

/** What the camera is opened for. */
export type CaptureMode = 'photo' | 'video';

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
/** On a phone the card is shorter, and so is its fan. */
const FAN_SMALL = 0.56;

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
};
const CARD_WORDS: ViewStyle = { alignItems: 'center', gap: space.x1 };
const CARD_BUTTONS: ViewStyle = { alignItems: 'center', gap: space.x2 };

export type StartCardProps = {
  vm: PostStudioViewModel;
  /** 'stage': a card the size of the slide it will be. 'well', 'card': as tall as what it holds. */
  form: 'stage' | 'well' | 'card';
  stage?: { width: number; height: number };
  onMode: (mode: CaptureMode) => void;
  t: TFunction;
};

/** C-StartCard: where photos or a video come from. A file can be dropped anywhere, not only here. */
export function StartCard({ vm, form, stage, onMode, t }: StartCardProps): JSX.Element {
  const theme = useTheme();
  const [menuOpen, setMenuOpen] = useState(false);
  const camera = useRef<HostInstance | null>(null);
  const choose = presentChoose(vm, t);
  const capture = vm.capabilities.capture && !isPaused(vm.flags);
  const small = form === 'card';
  const take = (mode: CaptureMode) => (): void => {
    onMode(mode);
    vm.onCapture(mode);
  };
  const ground: ViewStyle =
    form === 'well'
      ? { backgroundColor: theme.color.well, padding: space.x8, minHeight: size.studioStartCard }
      : {
          backgroundColor: theme.color.surface,
          padding: small ? space.x6 : space.x8,
          ...elevationStyle(theme.name, 'card'),
        };
  return (
    <View
      style={[CARD, ground, { gap: small ? space.x4 : space.x6 }, stage ?? null]}
      testID="post.start-card"
    >
      <Fan small={small} t={t} />
      <View style={CARD_WORDS}>
        <Text role="heading" heading={2} align="center">
          {vm.capabilities.drop && vm.presentation === 'dialog'
            ? t('post:create.dropTitle')
            : t('post:studio.startTitle')}
        </Text>
        <Text role="caption" tone="secondary" align="center">
          {t('post:create.dropHelper')}
        </Text>
      </View>
      <View style={CARD_BUTTONS}>
        <Button
          variant="primary"
          icon="image"
          label={choose.label}
          disabled={choose.disabled}
          busy={choose.busy}
          // The press itself opens the chooser: a browser opens one for nothing later than that.
          onPress={vm.onChoose}
          testID="post.file-input"
        />
        {capture ? (
          <View ref={camera} collapsable={false}>
            <Button
              variant="secondary"
              icon="camera"
              label={t('post:create.capture')}
              onPress={() => {
                setMenuOpen(true);
              }}
              testID="post.capture"
            />
          </View>
        ) : null}
      </View>
      <Menu
        open={menuOpen}
        onClose={() => {
          setMenuOpen(false);
        }}
        anchor={camera}
        items={[
          {
            id: 'photo',
            label: t('post:create.capturePhoto'),
            icon: 'camera',
            onSelect: take('photo'),
          },
          {
            id: 'video',
            label: t('post:create.captureVideo'),
            icon: 'play',
            onSelect: take('video'),
          },
        ]}
        label={t('post:create.capture')}
        testID="post.capture-menu"
      />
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
  const corner = columns === 2 ? radius.row : radius.tile;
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

const STARTS: ViewStyle = { gap: space.x2 + space.pip };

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
      <Text role="eyebrow" tone="brand" heading={3}>
        {t('post:studio.startWords')}
      </Text>
      {children}
    </View>
  );
}
