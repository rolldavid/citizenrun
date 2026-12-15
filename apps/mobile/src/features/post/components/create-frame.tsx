import { useCallback, useEffect, useRef, useState } from 'react';
import type { JSX, ReactNode, RefObject } from 'react';
import { View } from 'react-native';
import type { LayoutChangeEvent, ViewInstance, ViewStyle } from 'react-native';

import type { CreateViewModel } from '@/features/post/view-models/create.types';
import { Banner } from '@/ui/components/banner';
import { Button } from '@/ui/components/button';
import { Dialog } from '@/ui/components/dialog';
import { Screen } from '@/ui/components/screen';
import { StickyFooter } from '@/ui/components/sticky-footer';
import type { StickyFooterProps } from '@/ui/components/sticky-footer';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { rule, size, space } from '@/ui/tokens';

import { pausedBannerText } from './present-create';
import { useGuardedClose } from './use-guarded-close';
import { usePostT } from './use-post-t';

export type CreateFrameProps = {
  vm: CreateViewModel;
  /**
   * The stage's media: the drop zone, the cropper or the preview. On the screen it runs from edge
   * to edge above the stage's controls; in the dialog it is the pane at the left.
   */
  media: ReactNode;
  /** How the media stands in the dialog's pane: filling it, or in a 4:5 box of its own height. */
  mediaFit: 'fill' | 'box';
  /** The stage's controls, at the gutter on the screen and in the pane at the right of the dialog. */
  controls: ReactNode;
  /** What is said above the stage's button; null while there is nothing to say. */
  notice: ReactNode;
  /** The stage's one button; null on a stage that has none. */
  primary: NonNullable<StickyFooterProps['primary']> | null;
  /** The overlays of the stage, drawn over the frame. */
  overlays: ReactNode;
};

/** The shared box of a post's media: four wide by five high. */
const BOX_RATIO = 4 / 5;
/** The narrowest the box is drawn. Where even that does not fit, the stage scrolls. */
const BOX_MIN = size.canvasMinCell;
/** C-Dialog's large frame is at most this share of the window's height. */
const DIALOG_SHARE = 0.9;

/**
 * The widest the 4:5 box may be so that it, and the `reach` points its media draws under it, stand
 * in `room` points of height; never under the narrowest box. Null while the room is not known.
 */
export function boxWidthFor(room: number | null, reach: number): number | null {
  if (room === null) {
    return null;
  }
  return Math.max(BOX_MIN, Math.floor((room - reach) * BOX_RATIO));
}

/**
 * How far a boxed media reaches below its 4:5 box, as it was laid out: the cropper draws its ratio
 * control there. Nothing until the media is laid out.
 */
function useReach(): { reach: number; onLayout: (event: LayoutChangeEvent) => void } {
  const [reach, setReach] = useState(0);
  const onLayout = useCallback((event: LayoutChangeEvent): void => {
    const { width, height } = event.nativeEvent.layout;
    setReach(Math.max(0, Math.round(height - width / BOX_RATIO)));
  }, []);
  return { reach, onLayout };
}

// As wide as the screen's column, and in the middle of a wider window with it.
const FOOT_COLUMN: ViewStyle = { width: '100%', maxWidth: size.feedColumn, alignSelf: 'center' };
// Clear of what scrolls under it: on a short phone the stage's controls end behind the footer.
const FOOT_NOTICE: ViewStyle = { paddingTop: space.x3, paddingBottom: space.x3 };
const CONTROLS: ViewStyle = { paddingBottom: space.x6 };
// A box narrower than the column stands in its middle.
const MIDDLE: ViewStyle = { alignItems: 'center' };

const ROW: ViewStyle = { flexDirection: 'row' };
const MEDIA_PANE: ViewStyle = { flex: 1, minWidth: 0, alignItems: 'center' };
// Gives the pane its height: the 4:5 box at the pane's width, never taller than the window allows.
const SIZER: ViewStyle = { width: '100%', aspectRatio: BOX_RATIO };
const BOXED: ViewStyle = { width: '100%' };
// What the boxed media draws under its box ends clear of the dialog's edge, as the button beside it does.
const PANE_BOXED: ViewStyle = { paddingBottom: space.x4 };
// Takes the focus and draws no ring: it only gives focus somewhere to stand.
const FOCUS_REST: ViewStyle = { outlineStyle: 'solid', outlineWidth: 0 };
const FILL: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };
const SIDE: ViewStyle = { width: size.messagesList };
const SIDE_BODY: ViewStyle = { flex: 1, padding: space.x4 };
const SIDE_CONTROLS: ViewStyle = { flex: 1 };
const SIDE_NOTICE: ViewStyle = { paddingTop: space.x4 };
const SIDE_BUTTON: ViewStyle = { paddingTop: space.x4 };

export const CREATE_TEST_IDS = {
  screen: 'post.create',
  dialog: 'post.create-dialog',
  banner: 'post.paused-banner',
} as const;

/** The paused banner: one sentence from edge to edge while posting, uploads or web video are off. */
function PausedBanner({ vm }: { vm: CreateViewModel }): JSX.Element | null {
  const { t } = usePostT();
  const text = pausedBannerText(vm, t);
  return text === null ? null : <Banner kind="info" text={text} testID={CREATE_TEST_IDS.banner} />;
}

/**
 * The screen form: one column under an app bar whose back asks before work is lost, the media
 * from edge to edge, the stage's controls at the gutter, and the stage's button in a footer.
 */
function ScreenFrame({
  vm,
  media,
  mediaFit,
  controls,
  notice,
  primary,
  overlays,
}: CreateFrameProps): JSX.Element {
  const { t } = usePostT();
  const layout = useBreakpoint();
  // Out of the column's gutter, to the edges of the column.
  const bleed: ViewStyle = { marginHorizontal: -layout.gutter };

  // A boxed media, the cropper, at the column's width can be as tall as the screen: its controls
  // would then lie under the footer with nothing to say so. The box is drawn as wide as lets it,
  // what it draws under it and the stage's controls stand between the app bar and the footer.
  const boxed = media !== null && mediaFit === 'box';
  const footed = primary !== null;
  const mediaRef = useRef<ViewInstance>(null);
  const footRef = useRef<ViewInstance>(null);
  // From the top of the media to the top of the footer, in the window.
  const [room, setRoom] = useState<number | null>(null);
  const [controlsHeight, setControlsHeight] = useState(0);
  const { reach, onLayout: onBoxLayout } = useReach();
  const measure = useCallback((): void => {
    const top = mediaRef.current;
    const foot = footRef.current;
    if (top === null || foot === null) {
      return;
    }
    top.measureInWindow((_x, mediaTop) => {
      foot.measureInWindow((_footX, footTop) => {
        const between = Math.round(footTop - mediaTop);
        setRoom(between > 0 ? between : null);
      });
    });
  }, []);
  // When the stage brings a box, and again whenever the window changes size.
  useEffect(() => {
    if (boxed && footed) {
      measure();
    }
  }, [boxed, footed, layout.width, layout.height, measure]);
  const fits =
    boxed && footed ? boxWidthFor(room === null ? null : room - controlsHeight, reach) : null;

  return (
    <>
      <Screen
        width="column"
        appBar={{ variant: 'screen', title: t('post:create.title'), onBack: vm.onBack }}
        footer={
          primary === null ? null : (
            // Its place in the window is read: the view is kept as one of its own.
            <View ref={footRef} collapsable={false} style={FOOT_COLUMN} onLayout={measure}>
              {notice === null ? null : (
                <View style={[FOOT_NOTICE, { paddingHorizontal: layout.gutter }]}>{notice}</View>
              )}
              <StickyFooter primary={primary} />
            </View>
          )
        }
        testID={CREATE_TEST_IDS.screen}
      >
        {/* A banner that comes or goes moves the media under it. */}
        <View style={bleed} onLayout={measure}>
          <PausedBanner vm={vm} />
        </View>
        {media === null ? null : boxed ? (
          <View ref={mediaRef} collapsable={false} style={[bleed, MIDDLE]}>
            <View style={[BOXED, fits === null ? null : { maxWidth: fits }]} onLayout={onBoxLayout}>
              {media}
            </View>
          </View>
        ) : (
          <View style={bleed}>{media}</View>
        )}
        <View
          style={CONTROLS}
          onLayout={(event) => {
            setControlsHeight(Math.round(event.nativeEvent.layout.height));
          }}
        >
          {controls}
          {primary === null ? notice : null}
        </View>
      </Screen>
      {overlays}
    </>
  );
}

/**
 * Gives the dialog's row the focus when the stage changes. The control that had it is gone, or is
 * now the next stage's button, and focus left on nothing leaves the keyboard outside the dialog.
 * The row takes it at its start, so Tab goes on to the stage's first control. The row can hold the
 * focus only from a stage change until the focus moves on: at any other time it is no stop, so the
 * dialog opens with its first control focused and Tab never rests on the row.
 */
function useStageFocus(
  stage: CreateViewModel['stage'],
  row: RefObject<ViewInstance | null>,
): { tabIndex?: -1; onBlur?: () => void } {
  const [shown, setShown] = useState(stage);
  const [resting, setResting] = useState(false);
  if (shown !== stage) {
    setShown(stage);
    setResting(true);
  }
  useEffect(() => {
    // On the web, whose element has attributes: a phone's view has none, and no focus to lose.
    const host = row.current;
    if (resting && host !== null && 'setAttribute' in host) {
      host.focus();
    }
  }, [resting, shown, row]);
  return resting
    ? {
        tabIndex: -1,
        onBlur: () => {
          setResting(false);
        },
      }
    : {};
}

/**
 * The dialog form: the media in a pane at the left, a rule, and at the right a pane with the
 * stage's controls and, at its foot, the stage's button. Closing it asks before work is lost;
 * while that question stands over it, the dialog stays.
 */
function DialogFrame({
  vm,
  media,
  mediaFit,
  controls,
  notice,
  primary,
  overlays,
}: CreateFrameProps): JSX.Element {
  const { t } = usePostT();
  const theme = useTheme();
  const layout = useBreakpoint();
  const onClose = useGuardedClose(vm.confirmDiscard, vm.onBack);
  const row = useRef<ViewInstance>(null);
  const rest = useStageFocus(vm.stage, row);
  const { reach, onLayout: onBoxLayout } = useReach();
  // The box is never wider than a canvas of the feed, so its height stays inside the window.
  const bound: ViewStyle = { maxWidth: layout.canvasWidth };
  // A boxed media draws under its box as well: the box gives way until both, and the room under
  // them, stand inside the tallest frame the dialog has.
  const fits = boxWidthFor(DIALOG_SHARE * layout.height, reach + space.x4) ?? layout.canvasWidth;
  const boundBoxed: ViewStyle = { maxWidth: Math.min(layout.canvasWidth, fits) };
  return (
    <Dialog
      open={true}
      size="lg"
      title={t('post:create.title')}
      onClose={onClose}
      testID={CREATE_TEST_IDS.dialog}
    >
      <View ref={row} style={[ROW, FOCUS_REST]} {...rest}>
        <View
          style={[
            MEDIA_PANE,
            mediaFit === 'fill' ? { backgroundColor: theme.color.well } : PANE_BOXED,
          ]}
        >
          {mediaFit === 'fill' ? (
            <>
              <View style={[SIZER, bound]} />
              <View style={FILL}>{media}</View>
            </>
          ) : (
            <View style={[BOXED, boundBoxed]} onLayout={onBoxLayout}>
              {media}
            </View>
          )}
        </View>
        <View style={{ width: rule.hairline, backgroundColor: theme.color.rule }} />
        <View style={SIDE}>
          <PausedBanner vm={vm} />
          <View style={SIDE_BODY}>
            <View style={SIDE_CONTROLS}>{controls}</View>
            {notice === null ? null : <View style={SIDE_NOTICE}>{notice}</View>}
            {primary === null ? null : (
              <View style={SIDE_BUTTON}>
                <Button {...primary} variant="primary" fullWidth={true} />
              </View>
            )}
          </View>
        </View>
      </View>
      {overlays}
    </Dialog>
  );
}

/** SCR-create's frame: a screen on a phone, a dialog over the app from the medium shell up. */
export function CreateFrame(props: CreateFrameProps): JSX.Element {
  return props.vm.presentation === 'dialog' ? (
    <DialogFrame {...props} />
  ) : (
    <ScreenFrame {...props} />
  );
}
