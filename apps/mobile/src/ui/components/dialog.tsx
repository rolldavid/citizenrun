import { useEffect, useId, useRef, useState } from 'react';
import type { ComponentRef, JSX, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, View } from 'react-native';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { head } from '@/platform/head';
import { elevationStyle } from '@/ui/elevation';
import { focusRingStyle } from '@/ui/focus';
import { useKeyboardCover } from '@/ui/keyboard';
import { motion, useDialogEnter, useFade } from '@/ui/motion';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { ShortcutLayerContext, useShortcutLayer } from '@/ui/shortcuts';
import { useTheme } from '@/ui/theme';
import { radius, size, space, z } from '@/ui/tokens';
import { HeroOverlayHost } from '@/ui/transition';

import { Button } from './button';
import { useDialogFocus } from './dialog-focus';
import { FormScroll, keepFocusHere } from './form-scroll';
import { mediaDialogSize } from './media-dialog';
import { useOverlay } from './overlay-registry';
import { Pressable } from './pressable';
import { Text } from './text';
import { ToastOutlet } from './toast';
import { usePageOverlay } from './use-page-overlay';

export type DialogProps = {
  open: boolean;
  onClose: () => void;
  /** A press on the scrim, where it does another thing than Escape. Default `onClose`. */
  onPressOutside?: () => void;
  /**
   * 'lg': a frame its children lay out. 'media': the same, sized to a 4:5 picture and a pane beside
   * it (`mediaDialogSize`).
   */
  size?: 'sm' | 'lg' | 'media';
  title: string;
  body?: string;
  actions?: readonly {
    label: string;
    variant: 'primary' | 'destructive' | 'secondary' | 'quiet';
    onPress: () => void;
    busy?: boolean;
    disabled?: boolean;
    testID: string;
  }[];
  dismissible?: boolean;
  /**
   * What the small frame holds scrolls by itself, as a list does. Default false: the frame scrolls
   * its words and its fields over its buttons.
   */
  ownScroll?: boolean;
  /** It takes the place of a dialog that is up already: it stands at once, with no entrance. */
  takesOver?: boolean;
  testID: string;
  children?: ReactNode;
};

/** C-Dialog's props with a title that may be absent: a sheet in its dialog form has none of its own. */
export type DialogFrameProps = Omit<DialogProps, 'title'> & {
  title: string | null;
  /** The accessible name of a frame with no title: its caller draws the heading. */
  label?: string;
  /** The widest the small frame is drawn. Default size.dialogMax. */
  width?: number;
};

type DialogAction = NonNullable<DialogProps['actions']>[number];

const NO_ACTIONS: readonly DialogAction[] = [];

const ROOT: ViewStyle = { flex: 1, alignItems: 'center', justifyContent: 'center' };
// The scrim is laid as a row, so the press target inside it is as tall as the window.
const SCRIM: ViewStyle = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  zIndex: z.scrim,
  flexDirection: 'row',
  overflow: 'hidden',
};
const FRAME: ViewStyle = {
  zIndex: z.overlay,
  width: '100%',
  borderRadius: radius.card,
};
// Never taller than the window less its gutters: what it holds gives way, and a list inside scrolls.
const FRAME_SM: ViewStyle = {
  ...FRAME,
  maxWidth: size.dialogMax,
  maxHeight: '100%',
  padding: space.x6,
};
// Its children own their padding, and what is too tall for the frame is theirs to scroll. In a
// window narrower than the frame may be, the gutter stays clear at each side.
const FRAME_LG: ViewStyle = {
  ...FRAME,
  maxWidth: size.profileColumn,
  maxHeight: '90%',
  overflow: 'hidden',
};
const FRAME_MEDIA: ViewStyle = { ...FRAME, overflow: 'hidden' };
const BODY: ViewStyle = { marginTop: space.x2 };
// It gives way in a frame at its full height, so the buttons under it stay in the window.
const CONTENT: ViewStyle = { marginTop: space.x4, flexShrink: 1, minHeight: 0 };
// The words and the fields of a small frame scroll over its buttons where they have less room than
// they need. The scrolling box runs to the frame's edges, so it cuts no focus ring.
const SCROLL: ViewStyle = {
  flexGrow: 0,
  flexShrink: 1,
  marginTop: -space.x6,
  marginHorizontal: -space.x6,
  marginBottom: -space.x2,
};
const SCROLLED: ViewStyle = {
  paddingTop: space.x6,
  paddingHorizontal: space.x6,
  paddingBottom: space.x2,
};
const ACTIONS: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  justifyContent: 'flex-end',
  gap: space.x2,
  marginTop: space.x6,
};

function hasContent(node: ReactNode): boolean {
  return node !== undefined && node !== null && node !== false;
}

function isStrong(action: DialogAction): boolean {
  return action.variant === 'primary' || action.variant === 'destructive';
}

/** The given order, with every primary or destructive action moved last. */
function ordered(actions: readonly DialogAction[]): readonly DialogAction[] {
  return [
    ...actions.filter((action) => !isStrong(action)),
    ...actions.filter((action) => isStrong(action)),
  ];
}

/**
 * How an overlay follows `open` (MO-sheet): it is laid out unseen, comes in from the next frame,
 * and stays until it has left, which takes `leaveMs` (default the fade). `stands`: it is seen from
 * its first frame.
 */
export function usePresence(
  open: boolean,
  leaveMs: number = motion.duration.fade,
  stands = false,
): { mounted: boolean; shown: boolean } {
  const [mounted, setMounted] = useState(open);
  const [entered, setEntered] = useState(open && stands);
  if (open && !mounted) {
    setMounted(true);
  }
  if (!open && entered) {
    setEntered(false);
  }

  useEffect(() => {
    if (open) {
      const frame = requestAnimationFrame(() => {
        setEntered(true);
      });
      return () => {
        cancelAnimationFrame(frame);
      };
    }
    if (!mounted) return undefined;
    const timer = setTimeout(() => {
      setMounted(false);
    }, leaveMs);
    return () => {
      clearTimeout(timer);
    };
  }, [open, mounted, leaveMs]);

  return { mounted, shown: open && entered };
}

/**
 * The frame C-Dialog and C-Sheet's dialog form share: a `Modal` holding the frame and, behind it,
 * the scrim. `surface` at the card radius with the overlay shadow and no rule; it fades in while
 * it scales up. The frame comes first in the tree, so focus starts inside it, and Tab wraps between
 * the Tab stops of its window: the scrim never keeps the focus. While it is up it holds the place
 * where a shared transition's overlay is drawn (MO-grid-to-post).
 */
export function DialogFrame({
  open,
  onClose,
  onPressOutside = onClose,
  size: sizeName = 'sm',
  title,
  body,
  actions = NO_ACTIONS,
  dismissible = true,
  ownScroll = false,
  takesOver = false,
  label,
  width,
  testID,
  children,
}: DialogFrameProps): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  const { t } = useTranslation('common');
  const titleId = useId();
  const { mounted, shown } = usePresence(open, motion.duration.fade, takesOver);
  const modal = useRef<ComponentRef<typeof Modal>>(null);
  const fade = useFade(shown);
  const enter = useDialogEnter(shown);
  const layer = useShortcutLayer(open);
  const [holdWindow, onScrimFocus] = useDialogFocus();
  // The frame stands in what the on-screen keyboard leaves of the window.
  const { covered, onLayout } = useKeyboardCover(mounted);
  // A frame that holds no control holds the focus itself, and shows it as any stop does (DS-focus).
  const [holdsFocus, setHoldsFocus] = useState(false);

  if (__DEV__ && actions.length > 3) {
    throw new Error('A dialog has at most three actions');
  }

  const large = sizeName !== 'sm';
  const media = sizeName === 'media' ? mediaDialogSize(layout) : null;
  const destructive = actions.some((action) => action.variant === 'destructive');
  // The large frame draws its children alone: its title is its name, and nothing more.
  const heading = large ? null : title;
  const sentence = large ? undefined : body;
  const hasText = heading !== null || sentence !== undefined;
  // What the dialog holds registers its shortcuts in the dialog's layer.
  const content = hasContent(children) ? (
    <ShortcutLayerContext.Provider value={layer}>{children}</ShortcutLayerContext.Provider>
  ) : (
    children
  );

  const words = (
    <>
      {heading === null ? null : (
        <View nativeID={titleId}>
          <Text role="heading" heading={2}>
            {heading}
          </Text>
        </View>
      )}
      {sentence === undefined ? null : (
        <View style={heading === null ? null : BODY}>
          <Text role="body" tone="secondary">
            {sentence}
          </Text>
        </View>
      )}
      {hasText && hasContent(children) ? <View style={CONTENT}>{content}</View> : content}
    </>
  );
  // The same at every width, so a phone that is turned keeps what is written in the dialog.
  const scrolls = !large && !ownScroll;

  return (
    <>
      <Modal
        ref={modal}
        transparent={true}
        animationType="none"
        visible={mounted}
        onRequestClose={() => {
          if (dismissible) onClose();
        }}
      >
        {/* The gutter stays clear round the small frame, and at each side of the large one. */}
        <View
          ref={holdWindow}
          onLayout={onLayout}
          style={[
            ROOT,
            large ? { paddingHorizontal: layout.gutter } : { padding: layout.gutter },
            covered === 0 ? null : { paddingBottom: covered + (large ? 0 : layout.gutter) },
          ]}
        >
          <Animated.View
            role={destructive ? 'alertdialog' : 'dialog'}
            aria-modal={true}
            aria-labelledby={heading === null ? undefined : titleId}
            aria-label={large && title !== null ? title : heading === null ? label : undefined}
            accessibilityViewIsModal={true}
            testID={testID}
            onFocus={(event) => {
              keepFocusHere(event);
              if (event.target === event.currentTarget) setHoldsFocus(true);
            }}
            onBlur={(event) => {
              if (event.target === event.currentTarget) setHoldsFocus(false);
            }}
            style={[
              media === null
                ? large
                  ? FRAME_LG
                  : FRAME_SM
                : [
                    FRAME_MEDIA,
                    {
                      width: media.width,
                      maxHeight:
                        covered === 0
                          ? media.maxHeight
                          : Math.min(media.maxHeight, layout.height - covered),
                    },
                    media.height === null ? null : { height: media.height },
                  ],
              large || media !== null || width === undefined ? null : { maxWidth: width },
              elevationStyle(theme.name, 'overlay'),
              { backgroundColor: theme.color.surface },
              holdsFocus ? focusRingStyle(theme, radius.card) : null,
              enter,
            ]}
          >
            {scrolls ? (
              <FormScroll
                style={SCROLL}
                contentContainerStyle={SCROLLED}
                keyboardShouldPersistTaps="handled"
                alwaysBounceVertical={false}
                showsVerticalScrollIndicator={false}
              >
                {words}
              </FormScroll>
            ) : (
              words
            )}
            {large || actions.length === 0 ? null : (
              <View style={ACTIONS}>
                {ordered(actions).map((action) => (
                  <Button
                    key={action.testID}
                    variant={action.variant}
                    label={action.label}
                    onPress={action.onPress}
                    busy={action.busy ?? false}
                    disabled={action.disabled ?? false}
                    testID={action.testID}
                  />
                ))}
              </View>
            )}
          </Animated.View>
          <Animated.View style={[SCRIM, { backgroundColor: theme.color.scrim }, fade]}>
            {dismissible ? (
              <Pressable
                role="button"
                label={t('ui.close')}
                feedback="none"
                // Focus stays inside the frame: a pointer presses the scrim, the keyboard has Escape.
                focusable={false}
                onFocusChange={onScrimFocus}
                testID={`${testID}-scrim`}
                onPress={onPressOutside}
              >
                <View style={{ width: layout.width }} />
              </Pressable>
            ) : null}
          </Animated.View>
          <ToastOutlet place="window" />
          {/* A modal stands above every view of the app: while this one is up, a shared
              transition's overlay is drawn here, above the scrim and the frame. */}
          {mounted ? <HeroOverlayHost /> : null}
        </View>
      </Modal>
      <head.ModalLayer target={modal} visible={mounted} />
      {/* While it leaves, the focus belongs to what opened over it or under it: the modal, which keeps
          the focus in its window for as long as it is mounted, can no longer take it back. */}
      {mounted && !open ? <head.CoveredView target={modal} /> : null}
    </>
  );
}

/**
 * C-Dialog: a centered modal that asks one question or holds one form. Its title asks the real
 * question and its body says what will happen. One dialog is open at a time; `Esc` and a press on
 * the scrim close it when it is dismissible.
 */
export function Dialog(props: DialogProps): JSX.Element {
  useOverlay('dialog', props.open, props.onClose);
  // The media size is Create's, which keeps what is being made and waits behind the page.
  const ofPage = props.size !== 'media' && props.dismissible !== false;
  usePageOverlay(props.open, props.onClose, ofPage);
  return <DialogFrame {...props} />;
}
