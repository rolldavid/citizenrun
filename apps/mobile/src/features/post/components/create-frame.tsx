import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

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

// As wide as the screen's column, and in the middle of a wider window with it.
const FOOT_COLUMN: ViewStyle = { width: '100%', maxWidth: size.feedColumn, alignSelf: 'center' };
// Clear of what scrolls under it: on a short phone the stage's controls end behind the footer.
const FOOT_NOTICE: ViewStyle = { paddingTop: space.x3, paddingBottom: space.x3 };
const CONTROLS: ViewStyle = { paddingBottom: space.x6 };

const ROW: ViewStyle = { flexDirection: 'row' };
const MEDIA_PANE: ViewStyle = { flex: 1, minWidth: 0, alignItems: 'center' };
// Gives the pane its height: the 4:5 box at the pane's width, never taller than the window allows.
const SIZER: ViewStyle = { width: '100%', aspectRatio: BOX_RATIO };
const BOXED: ViewStyle = { width: '100%' };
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
  controls,
  notice,
  primary,
  overlays,
}: CreateFrameProps): JSX.Element {
  const { t } = usePostT();
  const layout = useBreakpoint();
  // Out of the column's gutter, to the edges of the column.
  const bleed: ViewStyle = { marginHorizontal: -layout.gutter };
  return (
    <>
      <Screen
        width="column"
        appBar={{ variant: 'screen', title: t('post:create.title'), onBack: vm.onBack }}
        footer={
          primary === null ? null : (
            <View style={FOOT_COLUMN}>
              {notice === null ? null : (
                <View style={[FOOT_NOTICE, { paddingHorizontal: layout.gutter }]}>{notice}</View>
              )}
              <StickyFooter primary={primary} />
            </View>
          )
        }
        testID={CREATE_TEST_IDS.screen}
      >
        <View style={bleed}>
          <PausedBanner vm={vm} />
        </View>
        {media === null ? null : <View style={bleed}>{media}</View>}
        <View style={CONTROLS}>
          {controls}
          {primary === null ? notice : null}
        </View>
      </Screen>
      {overlays}
    </>
  );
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
  // The box is never wider than a canvas of the feed, so its height stays inside the window.
  const bound: ViewStyle = { maxWidth: layout.canvasWidth };
  return (
    <Dialog
      open={true}
      size="lg"
      title={t('post:create.title')}
      onClose={onClose}
      testID={CREATE_TEST_IDS.dialog}
    >
      <View style={ROW}>
        <View
          style={[MEDIA_PANE, mediaFit === 'fill' ? { backgroundColor: theme.color.well } : null]}
        >
          {mediaFit === 'fill' ? (
            <>
              <View style={[SIZER, bound]} />
              <View style={FILL}>{media}</View>
            </>
          ) : (
            <View style={[BOXED, bound]}>{media}</View>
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
