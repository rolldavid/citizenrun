import { useEffect, useRef, useState } from 'react';
import type { TFunction } from '@citizenrun/shared';
import { isSlideSticker } from '@citizenrun/shared/slide';
import type { JSX, ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { PostStudioViewModel, StudioSlide } from '@/features/post/view-models/create.types';
import { useHeldBack } from '@/features/post/view-models/use-held-back';
import { FormScroll } from '@/ui/components/form-scroll';
import { Notice } from '@/ui/components/notice';
import { Pressable } from '@/ui/components/pressable';
import { useCoveredHeight, useKeyboardPutAway } from '@/ui/keyboard';
import { useFade } from '@/ui/motion';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { radius, size, space, z } from '@/ui/tokens';
import { useAnnouncer } from '@/ui/use-announcer';
import { useKeepsFocus } from '@/ui/use-keeps-focus';

import { CreateNotice, PausedBanner } from '../create-notice';
import type { CaptureMode } from '../create-notice';
import { stepOut } from '../create-frame';
import { DiscardDialog } from '../discard-dialog';
import { pausedBannerText, presentPost } from '../present-create';
import { TagSheet } from '../tag-sheet';
import { FOCUS_REST, useStageFocus } from '../use-stage-focus';
import { usePostT } from '../use-post-t';
import { DetailsAuthor, DetailsCaption, DetailsTags } from './details-form';
import { PostPreview } from './post-preview';
import { SlideCanvas } from './slide-canvas';
import type { StageHand } from './slide-canvas';
import type { SlideStripProps } from './slide-strip';
import { DropOverlay, StartCard, Starters, StarterSection } from './start-stage';
import { Stickers } from './sticker-tray';
import { StudioHeader } from './studio-header';
import { STRIP_ROOM, studioLayout, studioRoom } from './studio-layout';
import type { SlidePlace, StudioLayout } from './studio-layout';
import { PictureTools, StudioDock, StudioPane, StudioStrip, TextRows } from './studio-tools';
import type { ToolsProps, Tray } from './studio-tools';
import { Travel } from './travel';
import { useBoxSteps } from './use-box-steps';
import { useCrossfade } from './use-crossfade';
import { useFocusKept } from './use-focus-kept';
import type { StageShown } from './use-stage-gestures';
import { useStudioToasts } from './use-studio-toasts';

/** A moment of a gesture, drawn as it is: only a still has one. */
export type StudioStill = {
  shown?: StageShown;
  carried?: NonNullable<SlideStripProps['carriedStill']>;
  /** The stickers are open. */
  stickers?: true;
};

const FILL: ViewStyle = { flex: 1, minHeight: 0 };
// The pane comes first in the tree, so the focus starts at its header, and stands at the right.
const PANES: ViewStyle = { flex: 1, minHeight: 0, flexDirection: 'row-reverse' };
const PANE: ViewStyle = { width: size.messagesList };
const MIDDLE: ViewStyle = { alignItems: 'center', justifyContent: 'center' };
const CLIPPED: ViewStyle = { overflow: 'hidden' };
const FULL: ViewStyle = { width: '100%', alignSelf: 'center' };
const GROWS: ViewStyle = { flexGrow: 1 };
const WIDE: ViewStyle = { flex: 1, minWidth: 0 };
// The picture is over what stands round it while it moves.
const OVER: ViewStyle = { zIndex: z.sticky };
// Laid as a row, so the press target inside it is as tall as the ground.
const GROUND: ViewStyle = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  flexDirection: 'row',
};

type StageProps = {
  vm: PostStudioViewModel;
  layout: StudioLayout;
  header: ReactNode;
  notice: ReactNode;
  /** What stands round the picture comes in after it. */
  arrives: StyleOf;
  t: TFunction;
};
type StyleOf = ReturnType<typeof useFade>;

/** Where a post begins: photos or a video, the camera, or words on a color. */
function StartStage({
  vm,
  layout,
  header,
  notice,
  arrives,
  onMode,
  bottom,
  t,
}: StageProps & { onMode: (mode: CaptureMode) => void; bottom: number }): JSX.Element {
  const banner = <PausedBanner vm={vm} />;
  const tall = layout.stage.height - 2 * space.x6;
  if (layout.mode === 'expanded') {
    return (
      <View style={PANES}>
        <View style={PANE}>
          {header}
          {banner}
          <ScrollView
            style={FILL}
            contentContainerStyle={{
              paddingTop: pausedBannerText(vm, t) === null ? 0 : space.x4,
              paddingHorizontal: space.x6,
              paddingBottom: space.x6,
              gap: space.x4,
            }}
            showsVerticalScrollIndicator={false}
          >
            {notice}
            <StarterSection t={t}>
              <Starters
                vm={vm}
                width={size.messagesList - 2 * space.x6}
                columns={2}
                gap={space.x3}
                t={t}
              />
            </StarterSection>
          </ScrollView>
        </View>
        <Animated.View style={[FILL, { padding: space.x6, paddingRight: 0 }, arrives]}>
          <StartCard
            vm={vm}
            least={tall}
            large={tall >= size.studioStartCard}
            onMode={onMode}
            t={t}
          />
        </Animated.View>
      </View>
    );
  }
  const phone = layout.mode === 'compact';
  const gutter = phone ? space.x4 : space.x6;
  return (
    <View style={FILL}>
      {header}
      {banner}
      <ScrollView
        style={FILL}
        contentContainerStyle={{
          flexGrow: 1,
          paddingTop: space.x2,
          paddingHorizontal: gutter,
          paddingBottom: phone ? space.x4 + bottom : space.x6,
          gap: space.x6,
        }}
        showsVerticalScrollIndicator={false}
      >
        {notice}
        <View style={GROWS}>
          <StartCard
            vm={vm}
            least={phone ? size.studioStartLeast : size.studioStartCard}
            large={!phone}
            onMode={onMode}
            t={t}
          />
        </View>
        <StarterSection t={t}>
          <Starters
            vm={vm}
            width={layout.stage.width - 2 * gutter}
            columns={phone ? 3 : 6}
            gap={space.x2}
            t={t}
          />
        </StarterSection>
      </ScrollView>
    </View>
  );
}

/** One slide on its stage, with the tools of what is selected on it, beside it or under it. */
function EditStage({
  vm,
  slide,
  layout,
  header,
  notice,
  arrives,
  from,
  hand,
  onHand,
  inDialog,
  bottom,
  still,
  t,
}: StageProps & {
  slide: StudioSlide;
  from: SlidePlace | null;
  hand: StageHand;
  onHand: (hand: StageHand) => void;
  inDialog: boolean;
  bottom: number;
  still: StudioStill | undefined;
}): JSX.Element {
  const theme = useTheme();
  const { studio } = vm;
  const { mode, stage, canvas } = layout;
  const { announce, region } = useAnnouncer('post.studio-said');
  const onStep = useBoxSteps(slide.boxes, studio.onBoxChange, announce, t);
  const typing = studio.typingBoxId !== null;
  // A finger selects nothing: what it does to a box it does on the box.
  const box =
    hand === 'touch' && !typing
      ? null
      : (slide.boxes.find((one) => one.id === studio.boxId) ?? null);
  const written = box === null || isSlideSticker(box) ? null : box;
  const phone = mode === 'compact';
  const beside = mode === 'expanded';
  const tools = useKeepsFocus(typing);
  const riding = phone && typing;
  const covered = useCoveredHeight(riding);
  const ground = useKeepsFocus(riding);
  // Words with no keyboard are put down: the question that asks to leave takes it for a moment only.
  // In a wider window something else may take the height, and the words are typed where they stand.
  useKeyboardPutAway(typing && !vm.confirmDiscard, () => {
    if (phone) studio.onEndTyping();
  });
  // The room above the tools while a phone's keyboard is up, which the words are typed in.
  const [room, setRoom] = useState<number | null>(null);
  const place = slide.kind === 'photo' ? slide.id : null;

  const [tray, setTray] = useState<{ of: string; open: Tray } | null>(null);
  const [stickers, setStickers] = useState(still?.stickers === true);
  const stickersTool = useRef<ViewInstance>(null);
  const positionTool = useRef<ViewInstance>(null);
  const surface = useRef<ViewInstance>(null);
  useFocusKept(studio, surface, positionTool);
  // While a finger works on the slide, nothing else is on the stage.
  const [held, setHeld] = useState(false);
  const rest = useFade(!(held && hand === 'touch'));

  const picture = (
    <SlideCanvas
      slide={slide}
      ratio={vm.ratio}
      stage={stage}
      canvas={canvas}
      corner={phone ? radius.none : radius.tile}
      label={t('post:studio.canvasLabel', {
        n: studio.slides.indexOf(slide) + 1,
        total: studio.slides.length,
      })}
      selectedBoxId={studio.boxId}
      typingBoxId={studio.typingBoxId}
      typingRoom={phone ? Math.min(room ?? stage.height, stage.height) : null}
      enabled={!vm.preparing}
      hearsEscape={!inDialog}
      waits={vm.confirmDiscard}
      arrivedId={studio.arrivedId}
      hand={hand}
      onHand={onHand}
      onHeld={setHeld}
      onRaiseBox={studio.onRaiseBox}
      onSelectBox={studio.onSelectBox}
      onBoxChange={studio.onBoxChange}
      onStep={onStep}
      onStartTyping={studio.onStartTyping}
      onEndTyping={studio.onEndTyping}
      onRemoveBox={studio.onRemoveBox}
      onAddBox={
        studio.canAddBox
          ? () => {
              studio.onAddBox();
            }
          : null
      }
      onCropChange={(crop) => {
        if (place !== null) vm.onCropChange(place, crop);
      }}
      tools={
        <PictureTools
          vm={vm}
          slide={slide}
          box={box}
          canvas={canvas}
          pane={beside}
          dock={mode === 'medium'}
          tray={tray?.of === slide.id ? tray.open : null}
          onTray={(open) => {
            setTray(open === null ? null : { of: slide.id, open });
          }}
          stickers={stickers}
          onStickers={() => {
            setStickers(true);
          }}
          stickersRef={stickersTool}
          positionRef={positionTool}
          keys={hand === 'keys'}
          t={t}
        />
      }
      onEscape={() => {
        if (studio.positionOpen) studio.onTogglePosition();
        else studio.onSelectBox(null);
      }}
      surface={surface}
      {...(still?.shown === undefined ? {} : { shownStill: still.shown })}
      t={t}
      testID="post.canvas"
    />
  );
  const inset = phone ? space.x4 : space.x6;
  const across = beside ? size.messagesList : stage.width;
  const props: ToolsProps = {
    vm,
    slide,
    box,
    canvas,
    width: across - 2 * inset,
    inset,
    onStep,
    keys: hand === 'keys',
    announce,
    positionRef: positionTool,
    notice,
    ...(still?.carried === undefined ? {} : { carriedStill: still.carried }),
    t,
  };
  // While the slides are drawn nothing may change.
  const reach = vm.preparing ? 'none' : 'auto';
  const tiles = (
    <Stickers
      vm={vm}
      open={stickers}
      onClose={() => {
        setStickers(false);
      }}
      anchor={stickersTool}
      phone={phone}
      holdsBack={!inDialog}
      t={t}
    />
  );

  if (beside) {
    const strip = layout.strip === 'stage';
    return (
      <View style={PANES}>
        <View style={PANE}>
          {header}
          <PausedBanner vm={vm} />
          <Animated.View ref={tools} style={[FILL, arrives]} pointerEvents={reach}>
            <StudioPane {...props} strip={!strip} />
          </Animated.View>
        </View>
        <View style={FILL}>
          <View style={[stage, OVER]}>
            <Travel from={from} to={layout.place}>
              {picture}
            </Travel>
          </View>
          {strip ? (
            <Animated.View
              style={[{ height: STRIP_ROOM, justifyContent: 'center' }, arrives]}
              pointerEvents={reach}
            >
              <StudioStrip {...props} />
            </Animated.View>
          ) : null}
        </View>
        {tiles}
        {region}
      </View>
    );
  }
  return (
    <View style={[FILL, { paddingBottom: covered }]}>
      <Animated.View style={[OVER, rest]}>{header}</Animated.View>
      <PausedBanner vm={vm} />
      {riding ? null : <View style={{ height: layout.lead }} />}
      <View
        style={[
          riding ? FILL : { height: stage.height },
          // On its way the picture is larger or smaller than its place.
          riding ? { overflow: 'hidden' } : null,
          { backgroundColor: theme.color.bg },
        ]}
        onLayout={(event) => {
          setRoom(Math.round(event.nativeEvent.layout.height));
        }}
      >
        {riding ? (
          // The ground round the slide puts the words down, as a press beside them on it does.
          // A screen reader has the "Done" of the bar and not this one too.
          <View
            ref={ground}
            aria-hidden={true}
            accessibilityElementsHidden={true}
            importantForAccessibility="no-hide-descendants"
            style={GROUND}
          >
            <Pressable
              role="button"
              label={t('post:studio.done')}
              feedback="none"
              // For a hand alone: the keyboard has "Done" and Escape.
              focusable={false}
              onPress={studio.onEndTyping}
              testID="post.ground"
            >
              <View style={{ width: stage.width }} />
            </Pressable>
          </View>
        ) : null}
        <Travel from={from} to={layout.place}>
          {picture}
        </Travel>
      </View>
      <Animated.View
        ref={tools}
        style={[riding ? null : FILL, rest]}
        pointerEvents={reach}
        testID="post.dock"
      >
        <Animated.View style={[riding ? null : FILL, arrives]}>
          <ScrollView
            style={riding ? null : FILL}
            contentContainerStyle={{
              // On a phone the tools stand at the foot, where a thumb is.
              flexGrow: 1,
              justifyContent: phone ? 'flex-end' : 'flex-start',
              paddingTop: space.x3,
              paddingHorizontal: inset,
              paddingBottom: phone ? space.x2 + (riding ? 0 : bottom) : space.x4,
              gap: space.x2,
            }}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="always"
          >
            {riding && written !== null ? (
              <TextRows {...props} box={written} />
            ) : (
              <StudioDock {...props} whole={!phone} columns={phone ? 2 : 3} />
            )}
          </ScrollView>
        </Animated.View>
      </Animated.View>
      {tiles}
      {region}
    </View>
  );
}

const BESIDE_CAPTION: ViewStyle = { flexDirection: 'row', gap: space.x4, zIndex: z.sticky };
/** The caption stands this many lines tall before it is written: as tall as a picture beside it. */
const LINES = { beside: 4, under: 3, pane: 6 } as const;
const OVER_CAPTION: ViewStyle = { gap: space.x4, zIndex: z.sticky };

/** What will be posted, and what is said with it. */
function DetailsStage({
  vm,
  layout,
  header,
  notice,
  arrives,
  from,
  caption,
  onCaptionChange,
  onOpenTags,
  t,
}: StageProps & {
  from: SlidePlace | null;
  caption: string;
  onCaptionChange: (text: string) => void;
  onOpenTags: () => void;
}): JSX.Element {
  const { studio } = vm;
  const { mode, stage, canvas } = layout;
  const phone = mode === 'compact';
  const beside = mode === 'expanded';
  const over = phone && layout.preview === 'over';
  const preview = (
    <Travel from={from} to={layout.place}>
      <PostPreview
        slides={studio.slides}
        videoItem={studio.video}
        start={Math.max(
          studio.slides.findIndex((slide) => slide.id === studio.slideId),
          0,
        )}
        onIndexChange={(index) => {
          const slide = studio.slides[index];
          if (slide !== undefined) studio.onSelectSlide(slide.id);
        }}
        width={canvas.width}
        ratio={vm.ratio}
        small={phone}
        corner={phone && !over ? radius.small : radius.tile}
        arrives={arrives}
        t={t}
      />
    </Travel>
  );
  const post = presentPost(vm, t);
  const words = (
    <DetailsCaption
      value={caption}
      onChange={onCaptionChange}
      lines={over ? LINES.under : phone ? LINES.beside : LINES.pane}
      t={t}
    />
  );
  const notices = (
    <>
      {notice}
      {post.disabled && pausedBannerText(vm, t) === null ? (
        <Notice kind="info" text={post.label} testID="post.waits" />
      ) : null}
    </>
  );
  const author = <DetailsAuthor vm={vm} t={t} />;
  const tags = <DetailsTags vm={vm} onOpen={onOpenTags} t={t} />;
  if (phone) {
    return (
      <View style={FILL}>
        {header}
        <PausedBanner vm={vm} />
        <FormScroll
          style={FILL}
          contentContainerStyle={{
            flexGrow: 1,
            paddingTop: space.x3,
            paddingHorizontal: space.x4,
            paddingBottom: space.x6,
            gap: space.x4,
          }}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          <View style={over ? OVER_CAPTION : BESIDE_CAPTION}>
            <View style={over ? MIDDLE : null}>{preview}</View>
            <Animated.View style={[over ? null : WIDE, arrives]}>{words}</Animated.View>
          </View>
          <Animated.View style={[{ gap: space.x4 }, arrives]}>
            {notices}
            {tags}
            {author}
          </Animated.View>
        </FormScroll>
      </View>
    );
  }
  const pane = (
    <FormScroll
      style={FILL}
      contentContainerStyle={{
        flexGrow: 1,
        paddingTop: space.x4,
        paddingHorizontal: space.x6,
        paddingBottom: space.x6,
        gap: space.x4,
      }}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
    >
      <Animated.View style={[{ gap: space.x4 }, arrives]}>
        {notices}
        {author}
        {words}
        {tags}
      </Animated.View>
    </FormScroll>
  );
  const shown = <View style={[MIDDLE, OVER, stage]}>{preview}</View>;
  if (beside) {
    return (
      <View style={PANES}>
        <View style={PANE}>
          {header}
          <PausedBanner vm={vm} />
          {pane}
        </View>
        <View style={FILL}>{shown}</View>
      </View>
    );
  }
  return (
    <View style={FILL}>
      {header}
      <PausedBanner vm={vm} />
      {shown}
      {pane}
    </View>
  );
}

/**
 * The post studio: choosing photos, a video or words, making each slide, and what is said with the
 * post. It fills the frame it is given, a dialog or a phone's screen, and stays while the stages
 * change; between the slides and the details the picture itself moves. The caption as typed and
 * whether the tag picker is open are its own; everything else is the view-model's.
 */
export function CreateStudio({
  vm,
  still,
}: {
  vm: PostStudioViewModel;
  still?: StudioStill;
}): JSX.Element {
  const { t } = usePostT();
  const theme = useTheme();
  const window = useBreakpoint();
  const insets = useSafeAreaInsets();
  const { studio } = vm;
  const { CaptureHost, stage } = studio;
  const inDialog = vm.presentation === 'dialog';
  const slide = studio.slides.find((one) => one.id === studio.slideId) ?? studio.slides[0] ?? null;

  const room = studioRoom(window, inDialog, insets);
  const { breakpoint } = room;
  const layout = studioLayout(room, stage, vm.ratio);

  // Where the picture stood on the stage before: it moves from there.
  const [walk, setWalk] = useState<{ stage: typeof stage; from: SlidePlace | null }>({
    stage,
    from: null,
  });
  if (walk.stage !== stage) {
    const pictured = walk.stage !== 'start' && stage !== 'start' && studio.video === null;
    setWalk({
      stage,
      from: pictured ? studioLayout(room, walk.stage, vm.ratio).place : null,
    });
  }

  // What the camera was last opened for: a camera that was not allowed is asked for again for it.
  const [mode, setMode] = useState<CaptureMode>('photo');

  // The caption as typed. The draft arrives once, and is taken up while nothing else was typed.
  const [caption, setCaption] = useState(vm.draftCaption);
  const [draft, setDraft] = useState(vm.draftCaption);
  if (vm.draftCaption !== draft) {
    setDraft(vm.draftCaption);
    if (caption === draft) setCaption(vm.draftCaption);
  }

  // A search that is under way is a picker in use.
  const [tagsOpen, setTagsOpen] = useState(vm.tagPicker.status !== 'idle');

  // A phone is held in the hand until a pointer or the keys say otherwise. What is selected as the
  // studio opens was selected by one of them.
  const { boxId, typingBoxId, onSelectBox } = studio;
  const [hand, setHand] = useState<StageHand>(() =>
    breakpoint === 'compact' && (boxId === null || typingBoxId !== null) ? 'touch' : 'mouse',
  );
  const letsGo = hand === 'touch' && boxId !== null && typingBoxId === null;
  useEffect(() => {
    if (letsGo) onSelectBox(null);
  }, [letsGo, onSelectBox]);

  const tagsShown = tagsOpen && stage === 'details';
  useHeldBack(!inDialog && stage !== 'start', () => {
    if (vm.confirmDiscard) vm.onKeepEditing();
    else if (tagsShown) setTagsOpen(false);
    else stepOut(vm);
  });

  useStudioToasts(studio, t);
  const root = useRef<ViewInstance>(null);
  const rest = useStageFocus(stage, root, inDialog);
  const arrives = useCrossfade(stage);

  const viewed = slide === null ? 0 : studio.slides.indexOf(slide) + 1;
  // That only the first photos had room is told in a toast on the slides they became.
  const failed = vm.failure !== null && !(vm.failure === 'too_many_photos' && stage === 'edit');
  const notice: ReactNode =
    studio.notice === 'emptySlide' ? (
      <Notice
        kind="info"
        text={t('post:studio.emptySlide', { n: viewed })}
        testID="post.empty-slide"
      />
    ) : failed ? (
      <CreateNotice vm={vm} mode={mode} inPane={layout.mode === 'expanded'} key={vm.failure} />
    ) : null;

  const shared: StageProps = {
    vm,
    layout,
    header: (
      <StudioHeader
        vm={vm}
        mode={layout.mode}
        onDone={studio.onEndTyping}
        onPost={() => {
          vm.onPost(caption);
        }}
        t={t}
      />
    ),
    notice,
    arrives,
    t,
  };
  const frame: ViewStyle =
    layout.dialog === null || breakpoint === 'expanded'
      ? FILL
      : { height: layout.dialog.height, maxHeight: '100%' };
  return (
    <View
      ref={root}
      // The frame of a box at an edge reaches past the slide, and never past the stage.
      style={[frame, FULL, CLIPPED, FOCUS_REST, { backgroundColor: theme.color.bg }]}
      testID="post.studio"
      {...rest}
    >
      <CaptureHost />
      <View style={[FILL, { backgroundColor: theme.color.bg }]}>
        {stage === 'start' || (stage === 'edit' && slide === null) ? (
          <StartStage {...shared} onMode={setMode} bottom={insets.bottom} />
        ) : stage === 'edit' && slide !== null ? (
          <EditStage
            {...shared}
            slide={slide}
            from={walk.from}
            hand={hand}
            onHand={setHand}
            inDialog={inDialog}
            bottom={insets.bottom}
            still={still}
          />
        ) : (
          <DetailsStage
            {...shared}
            from={walk.from}
            caption={caption}
            onCaptionChange={(text) => {
              setCaption(text);
              vm.onCaptionChange(text);
            }}
            onOpenTags={() => {
              setTagsOpen(true);
            }}
          />
        )}
      </View>
      {vm.dragging && stage !== 'details' ? (
        <DropOverlay corner={inDialog ? radius.card : radius.none} t={t} />
      ) : null}
      <TagSheet
        vm={vm}
        open={tagsShown}
        onClose={() => {
          setTagsOpen(false);
        }}
      />
      <DiscardDialog vm={vm} />
    </View>
  );
}
