import { SlideDrawing, slideFieldFace } from '@citizenrun/cards/slide';
import type { TFunction } from '@citizenrun/shared';
import {
  SLIDE_ALIGNS,
  SLIDE_BACKGROUND_IDS,
  SLIDE_FONT_IDS,
  SLIDE_FONTS,
  slideTones,
  SLIDE_VERSION,
} from '@citizenrun/shared/slide';
import type {
  SlideAlign,
  SlideBackgroundId,
  SlideFontId,
  SlidePlate,
  SlideToneId,
} from '@citizenrun/shared/slide';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { letterDrop } from '@/features/post/view-models/slide-letters';
import { FaceText } from '@/ui/components/face-text';
import { Text } from '@/ui/components/text';
import type { IconName } from '@/ui/icons';
import { useTheme } from '@/ui/theme';
import { opacity, radius, rule, size, space } from '@/ui/tokens';

import { ChoiceGroup } from './choice-group';
import { StageTool } from './stage-tool';
import type { StageToolProps } from './stage-tool';
import { alignName, backgroundName, fontName, plateName, toneName } from './studio-words';

// The choices of the post studio: each shows the thing itself, and is named in words.

/** The size of "Aa" in a font's tile, and of a font's name on its chip, before the font's own factor. */
const SAMPLE = size.icon.standard + space.pip;
const CHIP_NAME = size.icon.small + space.pip;
const TILES_PER_ROW = 3;

const TILE: ViewStyle = {
  minHeight: size.fontTile,
  alignItems: 'center',
  justifyContent: 'center',
  borderRadius: radius.tile,
  borderWidth: rule.hairline,
};
const CHIP: ViewStyle = {
  minHeight: size.target,
  alignItems: 'center',
  justifyContent: 'center',
  borderRadius: radius.full,
  borderWidth: rule.hairline,
  paddingHorizontal: space.x4,
};

/** A few letters set in one of the slides' own faces, which is what a font looks like. */
export function SlideFaceText({
  font,
  points,
  color,
  children,
}: {
  font: SlideFontId;
  /** The size before the font's own factor. */
  points: number;
  color: string;
  children: string;
}): JSX.Element {
  const fontSize = points * SLIDE_FONTS[font].sizeFactor;
  const line = Math.ceil(fontSize * SLIDE_FONTS[font].lineStep);
  const drop = letterDrop(font, fontSize, line);
  const letters = (
    <FaceText face={slideFieldFace(font)} points={fontSize} line={line} color={color}>
      {children}
    </FaceText>
  );
  if (drop === 0) return letters;
  return <View style={{ transform: [{ translateY: drop }] }}>{letters}</View>;
}

/** C-FontPicker: the six faces, each drawn in itself. With no value a press adds a text in that face. */
export function FontPicker({
  value,
  onChange,
  layout,
  inset = 0,
  width,
  t,
  testID,
}: {
  value: SlideFontId | null;
  onChange: (id: SlideFontId) => void;
  layout: 'grid' | 'row';
  inset?: number;
  /** The room of the grid. */
  width?: number;
  t: TFunction;
  testID: string;
}): JSX.Element {
  const theme = useTheme();
  const adds = value === null;
  const options = SLIDE_FONT_IDS.map((id) => ({
    id,
    label: adds ? t('post:studio.addTextIn', { font: fontName(id, t) }) : fontName(id, t),
  }));
  const grid = layout === 'grid';
  const tile =
    width === undefined
      ? undefined
      : { width: Math.floor((width - (TILES_PER_ROW - 1) * space.x2) / TILES_PER_ROW) };
  return (
    <ChoiceGroup
      label={adds ? t('post:studio.addText') : t('post:studio.font')}
      options={options}
      value={value}
      onChange={onChange}
      asButtons={adds}
      layout={grid ? 'wrap' : 'row'}
      gap={space.x2}
      inset={inset}
      corner={grid ? radius.tile : radius.full}
      {...(tile === undefined ? {} : { optionStyle: tile })}
      testID={testID}
    >
      {({ id }, chosen) => {
        // The chosen one turns light, as every tool of the stage that is on does.
        const color = chosen ? theme.color.inverseText : theme.color.text;
        const ground = chosen
          ? { backgroundColor: theme.color.inverseBg, borderColor: theme.color.inverseBg }
          : { backgroundColor: theme.color.surface, borderColor: theme.color.ruleSoft };
        return grid ? (
          <View style={[TILE, ground]}>
            <SlideFaceText font={id} points={SAMPLE} color={color}>
              {t('post:studio.fanSample')}
            </SlideFaceText>
            <Text role="meta" tone={chosen ? 'inverse' : 'secondary'}>
              {fontName(id, t)}
            </Text>
          </View>
        ) : (
          <View style={[CHIP, ground]}>
            <SlideFaceText font={id} points={CHIP_NAME} color={color}>
              {fontName(id, t)}
            </SlideFaceText>
          </View>
        );
      }}
    </ChoiceGroup>
  );
}

const DOT_CELL: ViewStyle = {
  width: size.colorTarget,
  height: size.target,
  alignItems: 'center',
  justifyContent: 'center',
};
const DOT: ViewStyle = {
  width: size.colorDot,
  height: size.colorDot,
  borderRadius: radius.full,
  borderWidth: rule.hairline,
};

/** C-ColorDots: the colors that read where the words stand, and no others. */
export function ColorDots({
  options,
  value,
  onChange,
  plated,
  layout,
  inset = 0,
  t,
  testID,
}: {
  options: readonly SlideToneId[];
  value: SlideToneId;
  onChange: (id: SlideToneId) => void;
  /** True while the color is the plate's. */
  plated: boolean;
  layout: 'wrap' | 'row';
  inset?: number;
  t: TFunction;
  testID: string;
}): JSX.Element {
  const theme = useTheme();
  return (
    <ChoiceGroup
      label={plated ? t('post:studio.plateColor') : t('post:studio.color')}
      options={options.map((id) => ({ id, label: toneName(id, t) }))}
      value={value}
      onChange={onChange}
      layout={layout}
      gap={0}
      inset={inset}
      corner={radius.full}
      testID={testID}
    >
      {({ id }, chosen) => (
        <View style={DOT_CELL}>
          <View
            style={[
              DOT,
              { backgroundColor: slideTones[id], borderColor: theme.color.rule },
              chosen ? outlineOf(theme.color.text) : null,
            ]}
          />
        </View>
      )}
    </ChoiceGroup>
  );
}

/** The line round the one that is chosen, with its gap. */
export function outlineOf(color: string): ViewStyle {
  return {
    outlineStyle: 'solid',
    outlineWidth: rule.focus,
    outlineOffset: rule.focusGap,
    outlineColor: color,
  };
}

const SWATCH: ViewStyle = {
  width: size.swatch,
  height: size.swatch,
  borderRadius: radius.swatch,
  overflow: 'hidden',
};
const SWATCH_EDGE: ViewStyle = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  borderRadius: radius.swatch,
  borderWidth: rule.hairline,
};

/** C-SwatchGrid: the backgrounds, each drawn as a slide has it. */
export function SwatchGrid({
  value,
  onChange,
  layout,
  inner = 0,
  t,
  testID,
}: {
  value: SlideBackgroundId;
  onChange: (id: SlideBackgroundId) => void;
  layout: 'grid' | 'row';
  /** The room at the ends of the row, inside what it scrolls in. */
  inner?: number;
  t: TFunction;
  testID: string;
}): JSX.Element {
  const theme = useTheme();
  return (
    <ChoiceGroup
      label={t('post:studio.background')}
      options={SLIDE_BACKGROUND_IDS.map((id) => ({ id, label: backgroundName(id, t) }))}
      value={value}
      onChange={onChange}
      layout={layout === 'grid' ? 'wrap' : 'row'}
      gap={space.x2 + space.pip}
      inner={inner}
      corner={radius.swatch}
      drawn={{ width: size.swatch, height: size.swatch }}
      testID={testID}
    >
      {({ id }, chosen) => (
        <View style={[SWATCH, chosen ? outlineOf(theme.color.text) : null]}>
          <SlideDrawing
            design={{ v: SLIDE_VERSION, ratio: 'square', background: id, boxes: [] }}
            photoHref={null}
            width={size.swatch}
          />
          <View style={[SWATCH_EDGE, { borderColor: theme.color.ruleSoft }]} />
        </View>
      )}
    </ChoiceGroup>
  );
}

/** A background as a small round of itself: what the tool that opens the backgrounds shows. */
export function BackgroundDot({ background }: { background: SlideBackgroundId }): JSX.Element {
  const theme = useTheme();
  return (
    <View style={[BACKGROUND_DOT, { borderColor: theme.color.onMediaControl }]}>
      <SlideDrawing
        design={{ v: SLIDE_VERSION, ratio: 'square', background, boxes: [] }}
        photoHref={null}
        width={size.colorDot}
      />
    </View>
  );
}

const BACKGROUND_DOT: ViewStyle = {
  width: size.colorDot,
  height: size.colorDot,
  borderRadius: radius.full,
  borderWidth: rule.tab,
  overflow: 'hidden',
  alignItems: 'center',
  justifyContent: 'center',
};

/** The one after `value` in a round of choices. */
export function nextOf<Id>(options: readonly Id[], value: Id): Id {
  return options[(options.indexOf(value) + 1) % options.length] ?? value;
}

const GLYPH: ViewStyle = {
  width: size.icon.standard,
  height: size.icon.standard,
  borderRadius: radius.small,
  alignItems: 'center',
  justifyContent: 'center',
};

type StepProps<Id> = {
  value: Id;
  onChange: (id: Id) => void;
  on: StageToolProps['on'];
  announce: (text: string) => void;
  t: TFunction;
  testID: string;
};

/** C-PlateControl: what the words stand on. Each press takes the next: none, solid, sheer. */
export function PlateControl({
  options,
  value,
  onChange,
  on,
  announce,
  t,
  testID,
}: StepProps<SlidePlate> & { options: readonly SlidePlate[] }): JSX.Element {
  const theme = useTheme();
  const say = (plate: SlidePlate): string =>
    t('post:studio.plateIs', { name: plateName(plate, t) });
  return (
    <StageTool
      label={say(value)}
      on={on}
      haptic="selection"
      glyph={(tone) => (
        <View style={GLYPH}>
          {value === 'none' ? null : (
            <View
              style={[
                GLYPH,
                { position: 'absolute', backgroundColor: theme.color.onMediaControl },
                value === 'fill' ? null : { opacity: opacity.studioSheer },
              ]}
            />
          )}
          <Text role="label" tone={value === 'fill' ? 'inverse' : tone}>
            {t('post:studio.plateSample')}
          </Text>
        </View>
      )}
      onPress={() => {
        const next = nextOf(options, value);
        onChange(next);
        announce(say(next));
      }}
      testID={testID}
    />
  );
}

const ALIGN_ICON: Readonly<Record<SlideAlign, IconName>> = {
  left: 'alignLeft',
  center: 'alignCenter',
  right: 'alignRight',
};

/** Where the lines of a box stand in it. Each press takes the next: left, center, right. */
export function AlignControl({
  value,
  onChange,
  on,
  announce,
  t,
  testID,
}: StepProps<SlideAlign>): JSX.Element {
  const say = (align: SlideAlign): string =>
    t('post:studio.alignIs', { name: alignName(align, t) });
  return (
    <StageTool
      label={say(value)}
      on={on}
      haptic="selection"
      glyph={ALIGN_ICON[value]}
      onPress={() => {
        const next = nextOf(SLIDE_ALIGNS, value);
        onChange(next);
        announce(say(next));
      }}
      testID={testID}
    />
  );
}
