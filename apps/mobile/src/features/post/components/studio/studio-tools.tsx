import { LIMITS } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import type { SlideFontId } from '@citizenrun/shared/slide';
import { useEffect, useRef } from 'react';
import type { JSX, ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import type { ScrollViewInstance, ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import type { PostStudioViewModel, StudioSlide } from '@/features/post/view-models/create.types';
import type { StudioBox } from '@/features/post/view-models/slide-draft';
import { Button } from '@/ui/components/button';
import { cropRect, zoomView } from '@/ui/components/cropper-geometry';
import { IconButton } from '@/ui/components/icon-button';
import { Slider } from '@/ui/components/slider';
import { Icon } from '@/ui/components/icon';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import { sizeAt, sizePlace, zoomAt, zoomPlace } from './amounts';
import { AlignControl, ColorDots, FontPicker, PlateControl, SwatchGrid } from './choices';
import { photoView } from './photo-layer';
import { PositionPanel } from './position-panel';
import { SlideStrip } from './slide-strip';
import type { SlideStripProps } from './slide-strip';
import { useCrossfade } from './use-crossfade';
import type { StepBox } from './use-box-steps';

// The tools of what is selected and nothing else: a text, a text slide, or a photo. In the pane they
// stand under each other with their names; in the dock they are three rows.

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
  announce: (text: string) => void;
  notice: ReactNode;
  carriedStill?: SlideStripProps['carriedStill'];
  t: TFunction;
};

const SIGNS: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x2 };
const GROW: ViewStyle = { flex: 1, minWidth: 0 };
const SPREAD: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: space.x2,
};
const SECTION: ViewStyle = { gap: space.x2 + space.pip };

function Section({
  title,
  aside,
  children,
}: {
  title: string;
  aside?: string | null;
  children: ReactNode;
}): JSX.Element {
  return (
    <View style={SECTION}>
      <View style={SPREAD}>
        <Text role="eyebrow" tone="brand" heading={3}>
          {title}
        </Text>
        {aside == null ? null : (
          <Text role="meta" tone="secondary" tabular={true}>
            {aside}
          </Text>
        )}
      </View>
      {children}
    </View>
  );
}

/** How large the words are, between a small letter and a large one. */
function SizeSlider({
  box,
  vm,
  t,
}: {
  box: StudioBox;
  vm: PostStudioViewModel;
  t: TFunction;
}): JSX.Element {
  const letter = t('post:studio.plateSample');
  return (
    <Slider
      label={t('post:studio.size')}
      value={sizePlace(box.scale)}
      onChange={(place) => {
        vm.studio.onBoxChange(box.id, { scale: sizeAt(place) });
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
}: {
  slide: Extract<StudioSlide, { kind: 'photo' }>;
  canvas: { width: number; height: number };
  vm: PostStudioViewModel;
  t: TFunction;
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
      less={<Icon name="minus" size="small" tone="secondary" />}
      more={<Icon name="plus" size="small" tone="secondary" />}
      testID="post.zoom"
    />
  );
}

/** The count of a long text; null while there is room to spare. */
function countOf(vm: PostStudioViewModel, t: TFunction): { text: string; full: boolean } | null {
  const { textCount } = vm.studio;
  return textCount === null
    ? null
    : {
        text: t('post:studio.charCount', { n: textCount.count, max: textCount.max }),
        full: textCount.count >= textCount.max,
      };
}

function Count({ vm, t }: { vm: PostStudioViewModel; t: TFunction }): JSX.Element | null {
  const count = countOf(vm, t);
  return count === null ? null : (
    <Text
      role="meta"
      tone={count.full ? 'danger' : 'secondary'}
      tabular={true}
      testID="post.text-count"
    >
      {count.text}
    </Text>
  );
}

function stripProps(props: ToolsProps): Omit<SlideStripProps, 'layout'> {
  const { vm, announce, inset, carriedStill, t } = props;
  const { studio } = vm;
  return {
    slides: studio.slides,
    selectedId: studio.slideId,
    ratio: vm.ratio,
    inset,
    onSelect: studio.onSelectSlide,
    onMove: studio.onMoveSlide,
    onRemove: studio.onRemoveSlide,
    onRatioChange: vm.onRatioChange,
    canAdd: studio.canAddSlide,
    onAddPhotos: studio.onAddPhotos,
    onAddText: studio.onAddTextSlide,
    announce,
    ...(carriedStill === undefined ? {} : { carriedStill }),
    t,
    testID: 'post.strip',
  };
}

const PANE_BODY: ViewStyle = {
  paddingTop: space.x2,
  paddingHorizontal: space.x6,
  paddingBottom: space.x6,
  gap: space.cardPadding,
};
const COUNT: ViewStyle = { alignItems: 'flex-end' };

/** The tools of a selected text in the pane. */
function PaneBoxTools({ vm, box, width, onStep, t }: ToolsProps & { box: StudioBox }): JSX.Element {
  const { studio } = vm;
  const plated = box.plate === 'fill';
  return (
    <>
      <Section title={t('post:studio.font')}>
        <FontPicker
          value={box.font}
          onChange={(font) => {
            studio.onBoxChange(box.id, { font });
          }}
          layout="grid"
          width={width}
          t={t}
          testID="post.font"
        />
      </Section>
      <Section title={plated ? t('post:studio.plateColor') : t('post:studio.color')}>
        <ColorDots
          options={studio.colorOptions}
          value={box.tone}
          onChange={(tone) => {
            studio.onBoxChange(box.id, { tone });
          }}
          plated={plated}
          t={t}
          testID="post.color"
        />
      </Section>
      <Section title={t('post:studio.plate')}>
        <PlateControl
          options={studio.plateOptions}
          value={box.plate}
          onChange={(plate) => {
            studio.onBoxChange(box.id, { plate });
          }}
          layout="words"
          t={t}
          testID="post.plate"
        />
      </Section>
      <Section title={t('post:studio.sizeAndAlign')}>
        <View style={SIGNS}>
          <SizeSlider box={box} vm={vm} t={t} />
          <AlignControl
            value={box.align}
            onChange={(align) => {
              studio.onBoxChange(box.id, { align });
            }}
            t={t}
            testID="post.align"
          />
        </View>
        {studio.textCount === null ? null : (
          <View style={COUNT}>
            <Count vm={vm} t={t} />
          </View>
        )}
      </Section>
      <View style={{ gap: space.x2 }}>
        <View style={SPREAD}>
          <Button
            variant="quiet"
            size="sm"
            icon="move"
            label={t('post:studio.position')}
            selected={studio.positionOpen}
            onPress={studio.onTogglePosition}
            testID="post.position-toggle"
          />
          <Button
            variant="destructive"
            size="sm"
            icon="trash"
            label={t('post:studio.removeText')}
            onPress={() => {
              studio.onRemoveBox(box.id);
            }}
            testID="post.remove-text"
          />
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
      </View>
    </>
  );
}

/** The tools of a slide with nothing selected on it, in the pane. */
function PaneSlideTools({ vm, slide, canvas, width, t }: ToolsProps): JSX.Element {
  const { studio } = vm;
  const add = (font: SlideFontId): void => {
    studio.onAddBox(font);
  };
  return (
    <>
      {slide.kind === 'text' ? (
        <Section title={t('post:studio.background')}>
          <SwatchGrid
            value={slide.background}
            onChange={studio.onBackground}
            layout="grid"
            t={t}
            testID="post.background"
          />
        </Section>
      ) : (
        <Section title={t('post:studio.photo')}>
          <ZoomSlider slide={slide} canvas={canvas} vm={vm} t={t} />
          <Text role="caption" tone="secondary">
            {t('post:studio.photoHint')}
          </Text>
        </Section>
      )}
      <Section title={t('post:studio.addText')}>
        {studio.canAddBox ? (
          <FontPicker
            value={null}
            onChange={add}
            layout="grid"
            width={width}
            t={t}
            testID="post.add-text"
          />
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
      </Section>
      {slide.boxes.length === 0 ? null : (
        <Text role="caption" tone="secondary">
          {t('post:studio.textHint')}
        </Text>
      )}
    </>
  );
}

/** The pane at the right of the stage: the slides, then the tools of what is selected. */
export function StudioPane(props: ToolsProps): JSX.Element {
  const { vm, slide, box, notice, t } = props;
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
      <Section
        title={t('post:studio.slides')}
        aside={t('post:studio.slideCount', { n: studio.slides.length, max: LIMITS.photosPerPost })}
      >
        <SlideStrip {...stripProps(props)} inset={0} layout="wrap" />
      </Section>
      <Animated.View style={[{ gap: space.cardPadding }, fade]}>
        {box === null ? <PaneSlideTools {...props} /> : <PaneBoxTools {...props} box={box} />}
      </Animated.View>
    </ScrollView>
  );
}

const ROW: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x3 };
// On a narrow phone the room at the sides of a control's glyphs is what gives way.
const GIVES: ViewStyle = { flexShrink: 1 };
const ADD_TEXT: ViewStyle = { flexShrink: 0 };
const TIGHT: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x1 };
const END: ViewStyle = {
  flexGrow: 1,
  flexShrink: 0,
  flexDirection: 'row',
  justifyContent: 'flex-end',
};

/** The fonts and the colors of a text: the first two rows of the dock, and all of it while typing. */
export function DockWords({ vm, box, inset, t }: ToolsProps & { box: StudioBox }): JSX.Element {
  const { studio } = vm;
  return (
    <>
      <FontPicker
        value={box.font}
        onChange={(font) => {
          studio.onBoxChange(box.id, { font });
        }}
        layout="row"
        inset={inset}
        t={t}
        testID="post.font"
      />
      <View style={ROW}>
        <View style={GROW}>
          <ColorDots
            options={studio.colorOptions}
            value={box.tone}
            onChange={(tone) => {
              studio.onBoxChange(box.id, { tone });
            }}
            plated={box.plate === 'fill'}
            t={t}
            testID="post.color"
          />
        </View>
        <Count vm={vm} t={t} />
      </View>
    </>
  );
}

/** The dock of a slide with nothing selected on it. */
function DockSlide(props: ToolsProps): JSX.Element {
  const { vm, slide, canvas, inset, t } = props;
  const { studio } = vm;
  return (
    <>
      <View style={ROW}>
        <View style={ADD_TEXT}>
          <Button
            variant="secondary"
            size="sm"
            icon="text"
            label={studio.canAddBox ? t('post:studio.addText') : t('post:studio.boxLimit')}
            disabled={!studio.canAddBox}
            onPress={() => {
              studio.onAddBox();
            }}
            testID="post.add-text"
          />
        </View>
        <View style={[GROW, { marginRight: slide.kind === 'text' ? -inset : 0 }]}>
          {slide.kind === 'text' ? (
            <SwatchGrid
              value={slide.background}
              onChange={studio.onBackground}
              layout="row"
              t={t}
              testID="post.background"
            />
          ) : (
            <ZoomSlider slide={slide} canvas={canvas} vm={vm} t={t} />
          )}
        </View>
      </View>
      <SlideStrip {...stripProps(props)} layout="row" />
    </>
  );
}

/** The dock of a selected text. */
function DockBox(props: ToolsProps & { box: StudioBox; sized: boolean }): JSX.Element {
  const { vm, box, sized, t } = props;
  const { studio } = vm;
  return (
    <>
      <DockWords {...props} />
      <View style={TIGHT}>
        <View style={GIVES}>
          <PlateControl
            options={studio.plateOptions}
            value={box.plate}
            onChange={(plate) => {
              studio.onBoxChange(box.id, { plate });
            }}
            layout="glyphs"
            t={t}
            testID="post.plate"
          />
        </View>
        <View style={GIVES}>
          <AlignControl
            value={box.align}
            onChange={(align) => {
              studio.onBoxChange(box.id, { align });
            }}
            t={t}
            testID="post.align"
          />
        </View>
        {sized ? <SizeSlider box={box} vm={vm} t={t} /> : null}
        <View style={sized ? TIGHT : END}>
          <IconButton
            icon="move"
            label={t('post:studio.position')}
            onPress={studio.onTogglePosition}
            testID="post.position-toggle"
          />
          <IconButton
            icon="trash"
            tone="danger"
            label={t('post:studio.removeText')}
            onPress={() => {
              studio.onRemoveBox(box.id);
            }}
            testID="post.remove-text"
          />
        </View>
      </View>
    </>
  );
}

/** The tools under the stage: at most three rows, or the Position panel in their place. */
export function StudioDock({
  sized,
  columns,
  ...props
}: ToolsProps & {
  /** True where the row has room for the size slider. */
  sized: boolean;
  /** Steppers to a row in the Position panel. */
  columns: number;
}): JSX.Element {
  const { vm, box, width, onStep, notice, t } = props;
  const { studio } = vm;
  const shown = box === null ? 'slide' : studio.positionOpen ? 'position' : 'box';
  const fade = useCrossfade(`${props.slide.kind}/${shown}`);
  return (
    <Animated.View style={[{ gap: space.x2 }, fade]}>
      {notice}
      {box === null ? (
        <DockSlide {...props} />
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
      ) : (
        <DockBox {...props} box={box} sized={sized} />
      )}
    </Animated.View>
  );
}
