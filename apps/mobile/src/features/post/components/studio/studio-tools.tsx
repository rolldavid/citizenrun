import type { TFunction } from '@citizenrun/shared';
import { isSlideSticker } from '@citizenrun/shared/slide';
import type { SlideFontId } from '@citizenrun/shared/slide';
import { useEffect, useRef } from 'react';
import type { JSX, ReactNode, Ref } from 'react';
import { ScrollView, View } from 'react-native';
import type { ScrollViewInstance, ViewInstance, ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import type { PostStudioViewModel, StudioSlide } from '@/features/post/view-models/create.types';
import type { StudioBox, StudioText } from '@/features/post/view-models/slide-draft';
import { Button } from '@/ui/components/button';
import { cropRect, zoomView } from '@/ui/components/cropper-geometry';
import { Icon } from '@/ui/components/icon';
import { Slider } from '@/ui/components/slider';
import { Text } from '@/ui/components/text';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space } from '@/ui/tokens';
import type { ResolvedTone } from '@/ui/tone';

import { sizeAt, sizePlace, zoomAt, zoomPlace } from './amounts';
import {
  AlignControl,
  BackgroundDot,
  ColorDots,
  FontPicker,
  PlateControl,
  SwatchGrid,
} from './choices';
import { photoView } from './photo-layer';
import { PositionPanel } from './position-panel';
import { SlideStrip } from './slide-strip';
import type { SlideStripProps } from './slide-strip';
import { StageTool } from './stage-tool';
import { slideHeight } from './studio-layout';
import { StickerGlyph } from './sticker-glyph';
import { sized } from './use-box-steps';
import type { StepBox } from './use-box-steps';
import { useCrossfade } from './use-crossfade';

// The tools of what is selected and nothing else: a text, a text slide, or a photo. What is done to
// the slide floats on it; the slides in order and the tools of a text stand under it or beside it.

export type ToolsProps = {
  vm: PostStudioViewModel;
  slide: StudioSlide;
  box: StudioBox | null;
  /** The size of the slide on the stage, which the photo's zoom is worked out in. */
  canvas: { width: number; height: number };
  /** The width of the controls, less their inset. */
  width: number;
  /** The room beside the controls, which a row that scrolls runs into. */
  inset: number;
  onStep: StepBox;
  /** The person works with the keyboard: what only the keys need is shown. */
  keys: boolean;
  announce: (text: string) => void;
  /** The button of the steps, which gets the focus back when they close. */
  positionRef: Ref<ViewInstance>;
  notice: ReactNode;
  carriedStill?: SlideStripProps['carriedStill'];
  t: TFunction;
};

const GROW: ViewStyle = { flex: 1, minWidth: 0 };
const ROW: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x2 };
const COUNT: ViewStyle = { alignItems: 'flex-end' };

/** How large the words are, between a small letter and a large one. */
function SizeSlider({
  box,
  vm,
  t,
}: Pick<ToolsProps, 'vm' | 't'> & { box: StudioBox }): JSX.Element {
  const letter = t('post:studio.plateSample');
  return (
    <Slider
      label={t('post:studio.size')}
      value={sizePlace(box.scale)}
      onChange={(place) => {
        const to = sizeAt(place);
        // The lines of a text that is typed wrap anew; one that is done is made larger as it is.
        const typing = vm.studio.typingBoxId === box.id;
        vm.studio.onBoxChange(box.id, typing ? { scale: to } : sized(box, to));
      }}
      less={
        <Text role="meta" tone="secondary" hidden={true}>
          {letter}
        </Text>
      }
      more={
        <Text role="heading" tone="secondary" hidden={true}>
          {letter}
        </Text>
      }
      testID="post.size"
    />
  );
}

/** How far the photo is enlarged past filling the frame. */
function ZoomSlider({
  slide,
  canvas,
  vm,
  t,
}: Pick<ToolsProps, 'canvas' | 'vm' | 't'> & {
  slide: Extract<StudioSlide, { kind: 'photo' }>;
}): JSX.Element {
  const view = photoView(slide, canvas);
  return (
    <Slider
      label={t('post:studio.zoom')}
      value={zoomPlace(view.zoom)}
      onChange={(place) => {
        vm.onCropChange(
          slide.id,
          cropRect(zoomView(view, zoomAt(place), slide, canvas), slide, canvas),
        );
      }}
      less={<Icon name="image" size="small" tone="onMedia" />}
      more={<Icon name="image" size="medium" tone="onMedia" />}
      testID="post.zoom"
    />
  );
}

/** The count of a long text; nothing while there is room to spare. */
function Count({ vm, t }: Pick<ToolsProps, 'vm' | 't'>): JSX.Element | null {
  const { textCount } = vm.studio;
  return textCount === null ? null : (
    <Text
      role="meta"
      tone={textCount.count >= textCount.max ? 'danger' : 'secondary'}
      tabular={true}
      testID="post.text-count"
    >
      {t('post:studio.charCount', { n: textCount.count, max: textCount.max })}
    </Text>
  );
}

/** The slides of the post in order, in one row. */
export function StudioStrip({ vm, inset, announce, carriedStill, t }: ToolsProps): JSX.Element {
  const { studio } = vm;
  return (
    <SlideStrip
      slides={studio.slides}
      selectedId={studio.slideId}
      ratio={vm.ratio}
      inset={inset}
      onSelect={studio.onSelectSlide}
      onMove={studio.onMoveSlide}
      onRemove={studio.onRemoveSlide}
      canAdd={studio.canAddSlide}
      onAddPhotos={studio.onAddPhotos}
      onAddText={studio.onAddTextSlide}
      announce={announce}
      {...(carriedStill === undefined ? {} : { carriedStill })}
      t={t}
      testID="post.strip"
    />
  );
}

/** What stands open over the foot of the slide: the backgrounds, or the photo's zoom. */
export type Tray = 'background' | 'zoom';

const FLOATS: ViewStyle = {
  position: 'absolute',
  left: space.x3,
  right: space.x3,
  bottom: space.x3,
  gap: space.x2,
};
const ENDS: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'flex-end',
  justifyContent: 'space-between',
};
const TRAY: ViewStyle = {
  borderRadius: radius.full,
  minHeight: size.target + space.x3,
  justifyContent: 'center',
  overflow: 'hidden',
};
const SLIDER_ROOM: ViewStyle = { flexDirection: 'row', paddingHorizontal: space.x4 };

/** The shape of the post as an outline of it. */
function ShapeOutline({
  ratio,
  tone,
}: {
  ratio: PostStudioViewModel['ratio'];
  tone: ResolvedTone;
}): JSX.Element {
  const theme = useTheme();
  const width = size.icon.small + (ratio === 'square' ? space.pip : 0);
  return (
    <View
      style={{
        width,
        height: slideHeight(width, ratio),
        borderWidth: rule.tab,
        borderRadius: space.x1,
        borderColor: tone === 'inverse' ? theme.color.inverseText : theme.color.onMediaControl,
      }}
    />
  );
}

/**
 * What floats on the slide. With nothing selected: the shape of the post at the left, and at the
 * right the zoom of a photo or the background of a text slide, and the way to add a text. In a
 * dialog with a pane the last two stand there. A selected box has its two here on a phone; in a
 * dialog, where its tools stand beside the slide, what adds another one stays.
 */
export function PictureTools({
  vm,
  slide,
  box,
  canvas,
  pane,
  dock,
  tray,
  onTray,
  stickers,
  onStickers,
  stickersRef,
  positionRef,
  keys,
  t,
}: Pick<ToolsProps, 'vm' | 'slide' | 'box' | 'canvas' | 'positionRef' | 'keys' | 't'> & {
  /** The dialog has a pane, which holds the texts and the backgrounds. */
  pane: boolean;
  /** The dock has a row for the whole of a text's tools. */
  dock: boolean;
  tray: Tray | null;
  onTray: (tray: Tray | null) => void;
  /** The stickers are open. */
  stickers: boolean;
  onStickers: () => void;
  stickersRef: Ref<ViewInstance>;
}): JSX.Element | null {
  const theme = useTheme();
  const { studio } = vm;
  const adds = (
    <>
      <StageTool
        ref={stickersRef}
        label={studio.canAddSticker ? t('post:studio.stickers') : t('post:studio.stickerLimit')}
        glyph={(tone) => <StickerGlyph tone={tone} />}
        on="picture"
        open={stickers}
        disabled={!studio.canAddSticker}
        onPress={onStickers}
        testID="post.add-sticker"
      />
      {pane ? null : (
        <StageTool
          label={studio.canAddBox ? t('post:studio.addText') : t('post:studio.boxLimit')}
          glyph={(tone) => (
            <Text role="bodyStrong" tone={tone}>
              {t('post:studio.fanSample')}
            </Text>
          )}
          on="picture"
          disabled={!studio.canAddBox}
          onPress={() => {
            studio.onAddBox();
          }}
          testID="post.add-text"
        />
      )}
    </>
  );
  if (box !== null && (pane || dock)) {
    // The tools of the selected box stand beside the slide: the next one can be added at once.
    return studio.typingBoxId === null ? (
      <View style={FLOATS} pointerEvents="box-none">
        <View style={ENDS} pointerEvents="box-none">
          <View />
          <View style={ROW}>{adds}</View>
        </View>
      </View>
    ) : null;
  }
  if (box !== null) {
    return (
      <View style={FLOATS} pointerEvents="box-none">
        <View style={ENDS} pointerEvents="box-none">
          {keys || studio.positionOpen ? (
            <PositionTool vm={vm} positionRef={positionRef} on="picture" t={t} />
          ) : (
            <View />
          )}
          <RemoveTool vm={vm} box={box} on="picture" t={t} />
        </View>
      </View>
    );
  }
  const square = vm.ratio === 'square';
  return (
    <View style={FLOATS} pointerEvents="box-none">
      {tray === null ? null : (
        <View style={[TRAY, { backgroundColor: theme.color.mediaControlBg }]}>
          {tray === 'zoom' && slide.kind === 'photo' ? (
            <View style={SLIDER_ROOM}>
              <ZoomSlider slide={slide} canvas={canvas} vm={vm} t={t} />
            </View>
          ) : slide.kind === 'text' ? (
            <SwatchGrid
              value={slide.background}
              onChange={studio.onBackground}
              layout="row"
              inner={space.x4}
              t={t}
              testID="post.background"
            />
          ) : null}
        </View>
      )}
      <View style={ENDS} pointerEvents="box-none">
        <StageTool
          label={square ? t('post:studio.makePortrait') : t('post:studio.makeSquare')}
          glyph={(tone) => <ShapeOutline ratio={vm.ratio} tone={tone} />}
          on="picture"
          haptic="selection"
          onPress={() => {
            vm.onRatioChange(square ? 'portrait' : 'square');
          }}
          testID="post.strip-ratio"
        />
        <View style={ROW}>
          {slide.kind === 'photo' ? (
            <StageTool
              label={t('post:studio.zoom')}
              glyph="expand"
              on="picture"
              open={tray === 'zoom'}
              onPress={() => {
                onTray(tray === 'zoom' ? null : 'zoom');
              }}
              testID="post.zoom-toggle"
            />
          ) : pane ? null : (
            <StageTool
              label={t('post:studio.background')}
              glyph={() => <BackgroundDot background={slide.background} />}
              on="picture"
              open={tray === 'background'}
              onPress={() => {
                onTray(tray === 'background' ? null : 'background');
              }}
              testID="post.background-toggle"
            />
          )}
          {adds}
        </View>
      </View>
    </View>
  );
}

function PositionTool({
  vm,
  positionRef,
  on,
  t,
}: Pick<ToolsProps, 'vm' | 'positionRef' | 't'> & { on: 'picture' | 'ground' }): JSX.Element {
  return (
    <StageTool
      ref={positionRef}
      label={t('post:studio.position')}
      glyph="move"
      on={on}
      open={vm.studio.positionOpen}
      onPress={vm.studio.onTogglePosition}
      testID="post.position-toggle"
    />
  );
}

function RemoveTool({
  vm,
  box,
  on,
  t,
}: Pick<ToolsProps, 'vm' | 't'> & { box: StudioBox; on: 'picture' | 'ground' }): JSX.Element {
  return (
    <StageTool
      label={isSlideSticker(box) ? t('post:studio.removeSticker') : t('post:studio.removeText')}
      glyph="trash"
      on={on}
      onPress={() => {
        vm.studio.onRemoveBox(box.id);
      }}
      testID="post.remove-text"
    />
  );
}

type BoxProps = ToolsProps & { box: StudioBox };
type TextProps = ToolsProps & { box: StudioText };

/** The plate and the alignment of a text: each press takes the next. */
function StepTools({ vm, box, announce, t }: TextProps): JSX.Element {
  const { studio } = vm;
  return (
    <>
      <PlateControl
        options={studio.plateOptions}
        value={box.plate}
        onChange={(plate) => {
          studio.onBoxChange(box.id, { plate });
        }}
        on="ground"
        announce={announce}
        t={t}
        testID="post.plate"
      />
      <AlignControl
        value={box.align}
        onChange={(align) => {
          studio.onBoxChange(box.id, { align });
        }}
        on="ground"
        announce={announce}
        t={t}
        testID="post.align"
      />
    </>
  );
}

function Fonts({
  vm,
  box,
  layout,
  width,
  inset,
  t,
}: TextProps & { layout: 'grid' | 'row' }): JSX.Element {
  return (
    <FontPicker
      value={box.font}
      onChange={(font) => {
        vm.studio.onBoxChange(box.id, { font });
      }}
      layout={layout}
      inset={inset}
      {...(layout === 'grid' ? { width } : {})}
      t={t}
      testID="post.font"
    />
  );
}

function Colors({ vm, box, layout, t }: TextProps & { layout: 'wrap' | 'row' }): JSX.Element {
  return (
    <ColorDots
      options={vm.studio.colorOptions}
      value={box.tone}
      onChange={(tone) => {
        vm.studio.onBoxChange(box.id, { tone });
      }}
      plated={box.plate === 'fill'}
      layout={layout}
      t={t}
      testID="post.color"
    />
  );
}

/** The two rows of a text on a phone, and all there is while it is typed. */
export function TextRows(props: TextProps): JSX.Element {
  const { vm, inset, t } = props;
  return (
    <>
      <Fonts {...props} layout="row" />
      <View style={ROW}>
        <StepTools {...props} />
        <View style={[GROW, { marginRight: -inset }]}>
          <Colors {...props} layout="row" />
        </View>
        {vm.studio.textCount === null ? null : (
          <View style={{ marginLeft: inset }}>
            <Count vm={vm} t={t} />
          </View>
        )}
      </View>
    </>
  );
}

const PANE_BODY: ViewStyle = {
  flexGrow: 1,
  paddingTop: space.x4,
  paddingHorizontal: space.x6,
  paddingBottom: space.x6,
  gap: space.x6,
};
const SECTION: ViewStyle = { gap: space.x3 };

/** The tools of a selected text or sticker in the pane. */
function PaneBoxTools(props: BoxProps): JSX.Element {
  const { vm, box, width, onStep, t } = props;
  const { studio } = vm;
  const text = isSlideSticker(box) ? null : box;
  return (
    <>
      {text === null ? null : (
        <>
          <Fonts {...props} box={text} inset={0} layout="grid" />
          <Colors {...props} box={text} layout="wrap" />
        </>
      )}
      <View style={SECTION}>
        <View style={ROW}>
          <SizeSlider box={box} vm={vm} t={t} />
        </View>
        {studio.textCount === null ? null : (
          <View style={COUNT}>
            <Count vm={vm} t={t} />
          </View>
        )}
      </View>
      <View style={ENDS}>
        <View style={ROW}>
          {text === null ? null : <StepTools {...props} box={text} />}
          <PositionTool vm={vm} positionRef={props.positionRef} on="ground" t={t} />
        </View>
        <RemoveTool vm={vm} box={box} on="ground" t={t} />
      </View>
      {studio.positionOpen ? (
        <PositionPanel
          onStep={(step) => {
            onStep(box.id, step);
          }}
          width={width}
          columns={2}
          place="pane"
          onClose={null}
          t={t}
          testID="post.position"
        />
      ) : null}
    </>
  );
}

/** The tools of a slide with nothing selected on it, in the pane. */
function PaneSlideTools({ vm, slide, width, t }: ToolsProps): JSX.Element {
  const { studio } = vm;
  const add = (font: SlideFontId): void => {
    studio.onAddBox(font);
  };
  return (
    <>
      {slide.kind === 'text' ? (
        <SwatchGrid
          value={slide.background}
          onChange={studio.onBackground}
          layout="grid"
          t={t}
          testID="post.background"
        />
      ) : null}
      <View style={SECTION}>
        {studio.canAddBox ? (
          <>
            <Text role="label" heading={3}>
              {t('post:studio.addText')}
            </Text>
            <FontPicker
              value={null}
              onChange={add}
              layout="grid"
              width={width}
              t={t}
              testID="post.add-text"
            />
          </>
        ) : (
          <Button
            variant="secondary"
            size="sm"
            icon="text"
            label={t('post:studio.boxLimit')}
            disabled={true}
            testID="post.add-text"
          />
        )}
      </View>
    </>
  );
}

/** The pane at the right of the stage: the tools of what is selected. */
export function StudioPane({ strip, ...props }: ToolsProps & { strip: boolean }): JSX.Element {
  const { vm, slide, box, notice, inset } = props;
  const { studio } = vm;
  const scroller = useRef<ScrollViewInstance>(null);
  const fade = useCrossfade(`${slide.kind}/${box === null ? 'slide' : 'box'}`);
  const { positionOpen } = studio;
  useEffect(() => {
    // The panel opens at the end of the pane, under the button that opened it.
    if (positionOpen) scroller.current?.scrollToEnd({ animated: true });
  }, [positionOpen]);
  return (
    <ScrollView
      ref={scroller}
      style={GROW}
      contentContainerStyle={PANE_BODY}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="always"
    >
      {notice}
      {strip ? (
        <View style={{ marginHorizontal: -inset }}>
          <StudioStrip {...props} />
        </View>
      ) : null}
      <Animated.View style={[{ gap: space.x6 }, fade]}>
        {box === null ? <PaneSlideTools {...props} /> : <PaneBoxTools {...props} box={box} />}
      </Animated.View>
    </ScrollView>
  );
}

/** What stands under the stage: the slides in order, or the tools of the selected text. */
export function StudioDock({
  whole,
  columns,
  ...props
}: ToolsProps & {
  /** True where a third row has room for the size, the position and the way to remove. */
  whole: boolean;
  /** Steppers to a row in the Position panel. */
  columns: number;
}): JSX.Element {
  const { vm, box, width, inset, onStep, notice, t } = props;
  const { studio } = vm;
  const text = box === null || isSlideSticker(box) ? null : box;
  // Where there is one row, a sticker keeps the slides in view: what it needs floats on the slide.
  const strip = box === null || (text === null && !whole && !studio.positionOpen);
  const shown = strip ? 'slide' : studio.positionOpen ? 'position' : 'box';
  const fade = useCrossfade(`${props.slide.kind}/${shown}`);
  return (
    <Animated.View style={[{ gap: space.x2 }, fade]}>
      {notice}
      {strip ? (
        <View style={{ marginHorizontal: -inset, marginTop: notice === null ? 0 : space.x2 }}>
          <StudioStrip {...props} />
        </View>
      ) : studio.positionOpen ? (
        <PositionPanel
          onStep={(step) => {
            onStep(box.id, step);
          }}
          width={width}
          columns={columns}
          place="dock"
          onClose={studio.onTogglePosition}
          t={t}
          testID="post.position"
        />
      ) : whole ? (
        <>
          {text === null ? null : (
            <>
              <Fonts {...props} box={text} layout="row" />
              <View style={ROW}>
                <View style={GROW}>
                  <Colors {...props} box={text} layout="wrap" />
                </View>
                <Count vm={vm} t={t} />
              </View>
            </>
          )}
          <View style={ROW}>
            {text === null ? null : <StepTools {...props} box={text} />}
            <SizeSlider box={box} vm={vm} t={t} />
            <PositionTool vm={vm} positionRef={props.positionRef} on="ground" t={t} />
            <RemoveTool vm={vm} box={box} on="ground" t={t} />
          </View>
        </>
      ) : text === null ? null : (
        <TextRows {...props} box={text} />
      )}
    </Animated.View>
  );
}
