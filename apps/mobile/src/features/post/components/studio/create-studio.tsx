import type { TFunction } from '@citizenrun/shared';
import { useLayoutEffect, useRef, useState } from 'react';
import type { JSX, ReactNode, RefObject } from 'react';
import { ScrollView, View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { PostStudioViewModel, StudioSlide } from '@/features/post/view-models/create.types';
import { useHeldBack } from '@/features/post/view-models/use-held-back';
import { Button } from '@/ui/components/button';
import { FormScroll } from '@/ui/components/form-scroll';
import { IconButton } from '@/ui/components/icon-button';
import { Notice } from '@/ui/components/notice';
import { StickyFooter } from '@/ui/components/sticky-footer';
import { Text } from '@/ui/components/text';
import { useCoveredHeight } from '@/ui/keyboard';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { radius, size, space, z } from '@/ui/tokens';
import { useAnnouncer } from '@/ui/use-announcer';

import { CreateNotice, PausedBanner } from '../create-notice';
import type { CaptureMode } from '../create-notice';
import { DiscardDialog } from '../discard-dialog';
import { stepOut } from '../create-frame';
import { pausedBannerText, presentPost } from '../present-create';
import { TagSheet } from '../tag-sheet';
import { usePostT } from '../use-post-t';
import { StudioDetails } from './details-form';
import { PostPreview } from './post-preview';
import { SlideCanvas } from './slide-canvas';
import type { SlideStripProps } from './slide-strip';
import { DropOverlay, StartCard, Starters, StarterSection } from './start-stage';
import { studioLayout } from './studio-layout';
import type { StudioLayout } from './studio-layout';
import { DockWords, StudioDock, StudioPane } from './studio-tools';
import type { ToolsProps } from './studio-tools';
import { useBoxSteps } from './use-box-steps';
import { useCrossfade } from './use-crossfade';
import { useKeepsFocus } from './use-keeps-focus';
import type { StageShown } from './use-stage-gestures';
import { useStudioToasts } from './use-studio-toasts';

/** A moment of a gesture, drawn as it is: only a still has one. */
export type StudioStill = {
  shown?: StageShown;
  carried?: NonNullable<SlideStripProps['carriedStill']>;
};

const FILL: ViewStyle = { flex: 1, minHeight: 0 };
const GIVES: ViewStyle = { flexShrink: 1, minHeight: 0 };
// Takes the focus and draws no ring: it only gives focus somewhere to stand.
const FOCUS_REST: ViewStyle = { outlineStyle: 'solid', outlineWidth: 0 };
// The pane comes first in the tree, so the focus starts at its header, and stands at the right.
const PANES: ViewStyle = { flex: 1, minHeight: 0, flexDirection: 'row-reverse' };
const PANE: ViewStyle = { width: size.messagesList };
const MIDDLE: ViewStyle = { alignItems: 'center', justifyContent: 'center' };
const FULL: ViewStyle = { width: '100%', alignSelf: 'center' };

/**
 * Gives the studio the focus when the stage changes. The control that had it is gone, or is now the
 * next stage's button, and focus left on nothing leaves the keyboard outside the dialog. The studio
 * takes it at its start, so Tab goes on to the stage's first control, unless something in it has
 * taken the focus already. It can hold the focus only until the focus moves on.
 */
function useStageFocus(
  stage: string,
  root: RefObject<ViewInstance | null>,
): { tabIndex?: -1; onBlur?: () => void } {
  const [shown, setShown] = useState(stage);
  const [resting, setResting] = useState(false);
  if (shown !== stage) {
    setShown(stage);
    setResting(true);
  }
  // As the stage is put in place: the dialog gives a focus that is still lost to its first control.
  useLayoutEffect(() => {
    // On the web, whose element has attributes: a phone's view has none, and no focus to lose.
    const host: unknown = root.current;
    if (!resting || typeof host !== 'object' || host === null || !('setAttribute' in host)) return;
    const element = host as HTMLElement; // only a browser's element has the method
    if (!element.contains(element.ownerDocument.activeElement)) element.focus();
  }, [resting, shown, root]);
  return resting
    ? {
        tabIndex: -1,
        onBlur: () => {
          setResting(false);
        },
      }
    : {};
}

const HEADER: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  justifyContent: 'space-between',
  paddingHorizontal: space.x1,
  zIndex: z.sticky,
};
const HEADER_TITLE: ViewStyle = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  alignItems: 'center',
  justifyContent: 'center',
};
const HEADER_LEAD: ViewStyle = {
  flex: 1,
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x2,
};
const HEADER_ACTIONS: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x1 };
// A button that ends the bar stands further from its edge than an icon in its own target does.
const HEADER_LAST: ViewStyle = { paddingRight: space.x3 };

/**
 * The bar of the studio: the way back, its title, the one thing the stage ends with, and the way out
 * of the post. On a phone the tab bar is the way out of the first stage, and Back out of the slides.
 */
function StudioHeader({
  vm,
  mode,
  t,
}: {
  vm: PostStudioViewModel;
  mode: StudioLayout['mode'];
  t: TFunction;
}): JSX.Element {
  const { studio } = vm;
  const { stage } = studio;
  const phone = mode === 'compact';
  const beside = mode === 'expanded';
  const typing = studio.typingBoxId !== null;
  // Asking to leave takes nobody out of the words: a slide's, or the caption.
  const bar = useKeepsFocus(typing || stage === 'details');
  const closes = !phone || stage === 'details';
  const title = (
    <Text role="bodyStrong" heading={phone ? 1 : 2} numberOfLines={1}>
      {t('post:create.title')}
    </Text>
  );
  return (
    <View ref={bar} style={[HEADER, { height: phone ? size.appBar : size.studioHeader }]}>
      {beside ? null : (
        <View style={HEADER_TITLE} pointerEvents="none">
          {title}
        </View>
      )}
      <View style={HEADER_LEAD}>
        {stage === 'start' ? null : (
          <IconButton
            icon="back"
            label={t('common:ui.nav.back')}
            onPress={vm.onBack}
            testID="post.back"
          />
        )}
        {beside ? (
          <View style={stage === 'start' ? { paddingLeft: space.cardPadding } : null}>{title}</View>
        ) : null}
      </View>
      <View style={[HEADER_ACTIONS, closes ? null : HEADER_LAST]}>
        {stage !== 'edit' ? null : (
          // In a view of its own: a button places itself at the start of the row it stands in.
          <View>
            {phone && typing ? (
              <Button
                variant="quiet"
                size="sm"
                label={t('post:studio.done')}
                onPress={studio.onEndTyping}
                testID="post.typing-done"
              />
            ) : (
              <Button
                variant="primary"
                size="sm"
                label={t('post:create.next')}
                busy={vm.preparing}
                onPress={vm.onNext}
                testID="post.crop-confirm"
              />
            )}
          </View>
        )}
        {closes ? (
          <IconButton
            icon="close"
            label={t('common:ui.close')}
            onPress={vm.onLeave}
            testID="post.close"
          />
        ) : null}
      </View>
    </View>
  );
}

type StageProps = {
  vm: PostStudioViewModel;
  layout: StudioLayout;
  header: ReactNode;
  notice: ReactNode;
  t: TFunction;
};

const START_GAP = space.x3;

/** Where a post begins: photos or a video, or words on a color. */
function StartStage({
  vm,
  layout,
  header,
  notice,
  onMode,
  bottom,
  t,
}: StageProps & { onMode: (mode: CaptureMode) => void; bottom: number }): JSX.Element {
  const theme = useTheme();
  const banner = <PausedBanner vm={vm} />;
  if (layout.mode === 'expanded') {
    const inside = size.messagesList - 2 * space.x6;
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
              <Starters vm={vm} width={inside} columns={2} gap={START_GAP} t={t} />
            </StarterSection>
            <Text role="caption" tone="secondary">
              {t('post:studio.mixHelper')}
            </Text>
          </ScrollView>
        </View>
        <View style={[FILL, MIDDLE, { backgroundColor: theme.color.well }]}>
          <StartCard vm={vm} form="stage" stage={layout.canvas} onMode={onMode} t={t} />
        </View>
      </View>
    );
  }
  const phone = layout.mode === 'compact';
  const gutter = phone ? space.x4 : space.x6;
  return (
    <View style={phone ? FILL : GIVES}>
      {header}
      {banner}
      <ScrollView
        style={phone ? FILL : GIVES}
        contentContainerStyle={{
          paddingTop: space.x2,
          paddingHorizontal: gutter,
          paddingBottom: phone ? space.x6 + bottom : space.x6,
          gap: space.cardPadding,
        }}
        showsVerticalScrollIndicator={false}
      >
        {notice}
        <StartCard vm={vm} form={phone ? 'card' : 'well'} onMode={onMode} t={t} />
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

const DOCK: ViewStyle = { paddingTop: space.x3 };

/** One slide on its stage, with the tools of what is selected beside it or under it. */
function EditStage({
  vm,
  slide,
  layout,
  header,
  notice,
  inDialog,
  bottom,
  still,
  t,
}: StageProps & {
  slide: StudioSlide;
  inDialog: boolean;
  bottom: number;
  still: StudioStill | undefined;
}): JSX.Element {
  const theme = useTheme();
  const { studio } = vm;
  const { mode, stage, canvas } = layout;
  const { announce, region } = useAnnouncer('post.studio-said');
  const onStep = useBoxSteps(slide.boxes, studio.onBoxChange, announce, t);
  const box = slide.boxes.find((one) => one.id === studio.boxId) ?? null;
  const typing = studio.typingBoxId !== null;
  const phone = mode === 'compact';
  const tools = useKeepsFocus(typing);
  const covered = useCoveredHeight(phone && typing);
  // The room above the tools while a phone's keyboard is up, which the words are typed in.
  const [room, setRoom] = useState<number | null>(null);
  const place = slide.kind === 'photo' ? slide.id : null;

  const picture = (
    <SlideCanvas
      slide={slide}
      ratio={vm.ratio}
      stage={stage}
      canvas={canvas}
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
      {...(still?.shown === undefined ? {} : { shownStill: still.shown })}
      t={t}
      testID="post.canvas"
    />
  );
  const inset = phone ? space.x4 : space.x6;
  const across = mode === 'expanded' ? size.messagesList : stage.width;
  const props: ToolsProps = {
    vm,
    slide,
    box,
    canvas,
    width: across - 2 * inset,
    inset,
    onStep,
    announce,
    notice,
    ...(still?.carried === undefined ? {} : { carriedStill: still.carried }),
    t,
  };
  // While the slides are drawn nothing may change.
  const held = vm.preparing ? 'none' : 'auto';

  if (mode === 'expanded') {
    return (
      <View style={PANES}>
        <View style={PANE}>
          {header}
          <PausedBanner vm={vm} />
          <View ref={tools} style={FILL} pointerEvents={held}>
            <StudioPane {...props} />
          </View>
        </View>
        <View style={[FILL, MIDDLE, { backgroundColor: theme.color.well }]}>{picture}</View>
        {region}
      </View>
    );
  }
  const riding = phone && typing;
  return (
    <View style={[FILL, { paddingBottom: covered }]}>
      {header}
      <PausedBanner vm={vm} />
      <View
        style={[
          riding ? FILL : { height: stage.height },
          { overflow: 'hidden', backgroundColor: phone ? theme.color.bg : theme.color.well },
        ]}
        onLayout={(event) => {
          setRoom(Math.round(event.nativeEvent.layout.height));
        }}
      >
        {picture}
      </View>
      <View ref={tools} style={riding ? null : FILL} pointerEvents={held} testID="post.dock">
        <ScrollView
          style={riding ? null : FILL}
          contentContainerStyle={[
            DOCK,
            {
              paddingHorizontal: inset,
              paddingBottom: phone ? space.x2 + (riding ? 0 : bottom) : space.x4,
              gap: space.x2,
            },
          ]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="always"
        >
          {riding && box !== null ? (
            <DockWords {...props} box={box} />
          ) : (
            <StudioDock {...props} sized={!phone} columns={phone ? 2 : 3} />
          )}
        </ScrollView>
      </View>
      {region}
    </View>
  );
}

/** What will be posted, and what is said with it. */
function DetailsStage({
  vm,
  layout,
  header,
  notice,
  caption,
  onCaptionChange,
  onOpenTags,
  t,
}: StageProps & {
  caption: string;
  onCaptionChange: (text: string) => void;
  onOpenTags: () => void;
}): JSX.Element {
  const theme = useTheme();
  const { studio } = vm;
  const { mode, stage, canvas } = layout;
  const phone = mode === 'compact';
  const post = presentPost(vm, t);
  const primary = {
    label: post.label,
    disabled: post.disabled,
    onPress: () => {
      vm.onPost(caption);
    },
    testID: 'post.submit',
  };
  const preview = (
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
      room={stage.width}
      width={canvas.width}
      ratio={vm.ratio}
      peek={phone}
      t={t}
    />
  );
  const form = (
    <StudioDetails
      vm={vm}
      caption={caption}
      onCaptionChange={onCaptionChange}
      onOpenTags={onOpenTags}
      grow={!phone}
      t={t}
    />
  );
  if (phone) {
    return (
      <View style={FILL}>
        {header}
        <PausedBanner vm={vm} />
        <FormScroll
          style={FILL}
          contentContainerStyle={{ paddingTop: space.x2, paddingBottom: space.x6 }}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          <View style={MIDDLE}>{preview}</View>
          <View
            style={{ paddingHorizontal: space.cardPadding, paddingTop: space.x3, gap: space.x4 }}
          >
            {notice}
            {form}
          </View>
        </FormScroll>
        <StickyFooter primary={primary} />
      </View>
    );
  }
  const words = (
    <>
      <FormScroll
        style={FILL}
        contentContainerStyle={{
          flexGrow: 1,
          paddingTop: mode === 'medium' ? space.x4 : space.x2,
          paddingHorizontal: space.x6,
          gap: space.x4,
        }}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
      >
        {notice}
        {form}
      </FormScroll>
      <View style={{ paddingTop: space.x4, paddingHorizontal: space.x6, paddingBottom: space.x6 }}>
        <Button {...primary} variant="primary" size="lg" fullWidth={true} />
      </View>
    </>
  );
  const ground: ViewStyle = { backgroundColor: theme.color.well };
  if (mode === 'expanded') {
    return (
      <View style={PANES}>
        <View style={PANE}>
          {header}
          <PausedBanner vm={vm} />
          {words}
        </View>
        <View style={[FILL, MIDDLE, ground]}>{preview}</View>
      </View>
    );
  }
  return (
    <View style={FILL}>
      {header}
      <PausedBanner vm={vm} />
      <View style={[MIDDLE, ground, { height: stage.height }]}>{preview}</View>
      <View style={FILL}>{words}</View>
    </View>
  );
}

/**
 * The post studio: choosing photos, a video or words, making each slide, and what is said with the
 * post. It fills the frame it is given, a dialog or a phone's screen, and stays while the stages
 * change. The caption as typed and whether the tag picker is open are its own; everything else is
 * the view-model's.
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

  // A window that was made narrower or wider keeps the frame it has until its owner changes it.
  const breakpoint = inDialog
    ? window.breakpoint === 'compact'
      ? 'medium'
      : window.breakpoint
    : 'compact';
  const layout = studioLayout(
    { breakpoint, width: window.width, height: window.height, insets },
    stage,
    vm.ratio,
  );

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

  const tagsShown = tagsOpen && stage === 'details';
  useHeldBack(!inDialog && stage !== 'start', () => {
    if (vm.confirmDiscard) vm.onKeepEditing();
    else if (tagsShown) setTagsOpen(false);
    else stepOut(vm);
  });

  useStudioToasts(studio, t);
  const root = useRef<ViewInstance>(null);
  const rest = useStageFocus(stage, root);
  const fade = useCrossfade(stage);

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
    header: <StudioHeader vm={vm} mode={layout.mode} t={t} />,
    notice,
    t,
  };
  const ground = inDialog ? theme.color.surface : theme.color.bg;
  const frame: ViewStyle =
    layout.dialog === null || breakpoint === 'expanded'
      ? FILL
      : layout.dialog.height === null
        ? GIVES
        : { height: layout.dialog.height, maxHeight: '100%' };
  return (
    <View ref={root} style={[frame, FULL, FOCUS_REST]} testID="post.studio" {...rest}>
      <CaptureHost />
      <Animated.View
        style={[layout.dialog?.height === null ? GIVES : FILL, { backgroundColor: ground }, fade]}
      >
        {stage === 'start' || (stage === 'edit' && slide === null) ? (
          <StartStage {...shared} onMode={setMode} bottom={0} />
        ) : stage === 'edit' && slide !== null ? (
          <EditStage
            {...shared}
            slide={slide}
            inDialog={inDialog}
            bottom={insets.bottom}
            still={still}
          />
        ) : (
          <DetailsStage
            {...shared}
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
      </Animated.View>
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
