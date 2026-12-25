import { assertNever } from '@citizenrun/shared';
import { useEffect, useId, useRef, useState } from 'react';
import type { ComponentRef, JSX, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, View } from 'react-native';
import type { LayoutChangeEvent, ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { head } from '@/platform/head';
import { elevationStyle } from '@/ui/elevation';
import { focusRingStyle } from '@/ui/focus';
import { useKeyboardCover } from '@/ui/keyboard';
import { motion, useFade, useSheetRise } from '@/ui/motion';
import { TopInsetTaken, useWindowTopInset } from '@/ui/shells/top-chrome';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { ShortcutLayerContext, useShortcutLayer } from '@/ui/shortcuts';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space, z } from '@/ui/tokens';

import { DialogFrame, usePresence } from './dialog';
import { useDialogFocus } from './dialog-focus';
import { useOverlay } from './overlay-registry';
import { Pressable } from './pressable';
import { Text } from './text';
import { ToastOutlet } from './toast';
import { usePageOverlay } from './use-page-overlay';

export type SheetProps = {
  open: boolean;
  onClose: () => void;
  title?: string;
  /** The accessible name of a sheet with no title: its caller draws the heading. */
  label?: string;
  /** The widest its dialog form is drawn. Default size.dialogMax. */
  dialogWidth?: number;
  detents?: readonly ('content' | 'half' | 'full')[];
  dismissible?: boolean;
  footer?: ReactNode;
  testID: string;
  children: ReactNode;
};

type Detent = NonNullable<SheetProps['detents']>[number];

const CONTENT_ONLY: readonly Detent[] = ['content'];
const FULL_ONLY: readonly Detent[] = ['full'];

// The window, with the sheet at its bottom edge. The frame comes first, so focus starts inside it.
const ROOT: ViewStyle = { flex: 1, justifyContent: 'flex-end' };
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
// The frame is one fill to its edges, with its two top corners rounded and its foot square.
const FRAME: ViewStyle = {
  zIndex: z.overlay,
  borderTopLeftRadius: radius.card,
  borderTopRightRadius: radius.card,
};
// The screen inside a route's sheet paints its own ground to the frame's edges, so the corners cut it.
const HOLDS_SCREEN: ViewStyle = { overflow: 'hidden' };
// Out of sight and of reach, with all it holds kept as it was.
const COVERED: ViewStyle = { display: 'none' };
const GRABBER_ROW: ViewStyle = {
  alignItems: 'center',
  paddingTop: space.x2,
  paddingBottom: space.x3,
};
const GRABBER: ViewStyle = {
  width: size.sheetGrabber.width,
  height: size.sheetGrabber.height,
  borderRadius: radius.full,
};
const GRABBER_DRAWN = { width: size.sheetGrabber.width, height: size.sheetGrabber.height };
const TITLE: ViewStyle = { marginBottom: space.x2 };
// A sheet with a height of its own gives its content the room between its title and its footer.
const CONTENT_FILLS: ViewStyle = { flex: 1 };
const FOOTER: ViewStyle = { marginTop: space.x4 };
const DIALOG_FOOTER: ViewStyle = { marginTop: space.x6 };
// The frame fills the window's width and foot, so its focus ring is drawn inside its edge.
const RING_INSET = -(rule.focus + rule.focusGap);
/** The clear height over a sheet in which a toast stands above it, not on it. */
const TOAST_ROOM = size.listRowMin * 3;

function hasContent(node: ReactNode): boolean {
  return node !== undefined && node !== null && node !== false;
}

/**
 * Where a sheet rests while no drag can move it between its detents: at the tallest it is given,
 * so everything in it can be reached.
 */
function restOf(detents: readonly Detent[]): Detent {
  if (detents.includes('full')) return 'full';
  return detents.includes('half') ? 'half' : 'content';
}

/**
 * The height the sheet rests at, inside the window less its top inset. While a keyboard covers the
 * foot of the window, half a window is as much of it as there is over the keyboard.
 */
function heightOf(detent: Detent, windowHeight: number, covered: number): ViewStyle {
  switch (detent) {
    case 'content':
      return { maxHeight: '100%' };
    case 'half':
      return covered === 0 ? { height: '50%' } : { height: windowHeight / 2, maxHeight: '100%' };
    case 'full':
      return { height: '100%' };
    default:
      return assertNever(detent);
  }
}

type CompactSheetProps = Omit<SheetProps, 'detents' | 'dismissible' | 'dialogWidth'> & {
  detents: readonly Detent[];
  dismissible: boolean;
  /** It holds a whole screen, which has its own ground, gutters and insets. */
  holdsScreen?: boolean;
  /** Another screen stands over the one it belongs to: it is not drawn, and it keeps its content. */
  covered?: boolean;
};

/**
 * The compact form (D-035, D-843): a frame of `surface` with its top corners rounded and the
 * overlay shadow, as wide as the window and standing on its bottom edge, over the scrim. It rests
 * at the tallest of its detents, over the on-screen keyboard while that is up. Its content keeps clear of the side and bottom insets; the corners
 * and the round grabber belong to the frame, and the grabber is centered on it.
 */
function CompactSheet({
  open,
  onClose,
  title,
  label,
  detents,
  dismissible,
  footer,
  holdsScreen = false,
  covered: hidden = false,
  testID,
  children,
}: CompactSheetProps): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  const insets = useSafeAreaInsets();
  const windowTop = useWindowTopInset();
  const { t } = useTranslation('common');
  const titleId = useId();
  const { mounted, shown } = usePresence(open, motion.duration.sheet);
  const modal = useRef<ComponentRef<typeof Modal>>(null);
  const [frameHeight, setFrameHeight] = useState(0);
  const [outletTop, setOutletTop] = useState(0);
  const rise = useSheetRise(shown);
  const fade = useFade(shown);
  const layer = useShortcutLayer(open && !hidden);
  const [holdWindow, onScrimFocus] = useDialogFocus();
  const { covered, onLayout } = useKeyboardCover(mounted);
  // A frame that holds no control holds the focus itself, and shows it as any stop does (DS-focus).
  const [holdsFocus, setHoldsFocus] = useState(false);

  const detent = restOf(detents);
  const fills = detent !== 'content';
  // A toast stands over the sheet's top edge where the window has the room, so it covers nothing
  // of a short sheet; on a tall one it rises from the line above the footer.
  const clear = layout.height - windowTop - covered - frameHeight;
  const toastLift = frameHeight > 0 && clear >= TOAST_ROOM ? outletTop : 0;
  const bar = <View style={[GRABBER, { backgroundColor: theme.color.rule }]} />;

  return (
    <>
      <Modal
        ref={modal}
        transparent={true}
        animationType="none"
        statusBarTranslucent={true}
        navigationBarTranslucent={true}
        visible={mounted}
        onRequestClose={() => {
          if (dismissible && !hidden) onClose();
        }}
      >
        <View
          ref={holdWindow}
          onLayout={onLayout}
          style={[
            ROOT,
            { paddingTop: windowTop },
            covered === 0 ? null : { paddingBottom: covered },
            hidden ? COVERED : null,
          ]}
        >
          <Animated.View
            role="dialog"
            aria-modal={true}
            aria-labelledby={title === undefined ? undefined : titleId}
            aria-label={title === undefined ? label : undefined}
            accessibilityViewIsModal={true}
            testID={testID}
            onFocus={(event) => {
              if (event.target === event.currentTarget) setHoldsFocus(true);
            }}
            onBlur={(event) => {
              if (event.target === event.currentTarget) setHoldsFocus(false);
            }}
            onLayout={(event: LayoutChangeEvent) => {
              setFrameHeight(event.nativeEvent.layout.height);
            }}
            style={[
              holdsFocus
                ? { ...focusRingStyle(theme, radius.none), outlineOffset: RING_INSET }
                : null,
              FRAME,
              heightOf(detent, layout.height, covered),
              elevationStyle(theme.name, 'overlay'),
              holdsScreen
                ? { ...HOLDS_SCREEN, backgroundColor: theme.color.bg }
                : {
                    backgroundColor: theme.color.surface,
                    paddingLeft: layout.gutter + insets.left,
                    paddingRight: layout.gutter + insets.right,
                    // The keyboard stands where the bottom inset was.
                    paddingBottom: space.x6 + (covered === 0 ? insets.bottom : 0),
                  },
              rise,
            ]}
          >
            {/* Centered on the frame, which is as wide as the window, not on the safe area. */}
            <View
              style={[
                GRABBER_ROW,
                holdsScreen ? null : { marginLeft: -insets.left, marginRight: -insets.right },
              ]}
            >
              {dismissible ? (
                <Pressable
                  role="button"
                  label={t('ui.sheet.close')}
                  testID={`${testID}-grabber`}
                  drawn={GRABBER_DRAWN}
                  radius={radius.full}
                  onPress={onClose}
                >
                  {bar}
                </Pressable>
              ) : (
                bar
              )}
            </View>
            {title === undefined ? null : (
              <View nativeID={titleId} style={TITLE}>
                <Text role="title" heading={2}>
                  {title}
                </Text>
              </View>
            )}
            {/* What the sheet holds registers its shortcuts in the sheet's layer. */}
            <ShortcutLayerContext.Provider value={layer}>
              {fills ? <View style={CONTENT_FILLS}>{children}</View> : children}
            </ShortcutLayerContext.Provider>
            <View
              onLayout={(event: LayoutChangeEvent) => {
                setOutletTop(event.nativeEvent.layout.y);
              }}
            >
              <ToastOutlet place="sheet" active={open && !hidden} lift={toastLift} />
            </View>
            {hasContent(footer) ? (
              <View style={FOOTER}>
                <ShortcutLayerContext.Provider value={layer}>
                  {footer}
                </ShortcutLayerContext.Provider>
              </View>
            ) : null}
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
                onPress={onClose}
              >
                <View style={{ width: layout.width }} />
              </Pressable>
            ) : null}
          </Animated.View>
        </View>
      </Modal>
      <head.ModalLayer target={modal} visible={mounted} />
      {/* While it leaves, the focus belongs to what opened over it or under it: the modal, which keeps
          the focus in its window for as long as it is mounted, can no longer take it back. */}
      {mounted && !open ? <head.CoveredView target={modal} /> : null}
      {mounted && hidden ? <head.HiddenLayer target={modal} /> : null}
    </>
  );
}

/**
 * C-Sheet: a panel laid over the screen from the bottom on a phone, and the same content in a
 * centered dialog frame at medium and expanded. One sheet is open at a time. A sheet without a
 * title draws no heading: its caller gives the first child one. An open sheet keeps its form when
 * the window changes size.
 */
export function Sheet({
  open,
  onClose,
  title,
  label,
  dialogWidth,
  detents = CONTENT_ONLY,
  dismissible = true,
  footer,
  testID,
  children,
}: SheetProps): JSX.Element {
  const compact = useBreakpoint().breakpoint === 'compact';
  // An open sheet keeps the form it opened in: a phone browser turned on its side passes the compact
  // width, and the other form would mount the content anew and lose what was typed or chosen in it.
  const [inSheet, setInSheet] = useState(compact);
  if (!open && inSheet !== compact) {
    setInSheet(compact);
  }
  useOverlay('sheet', open, onClose);
  usePageOverlay(open, onClose, dismissible);

  if (inSheet) {
    return (
      <CompactSheet
        open={open}
        onClose={onClose}
        detents={detents}
        dismissible={dismissible}
        testID={testID}
        {...(title === undefined ? {} : { title })}
        {...(label === undefined ? {} : { label })}
        {...(footer === undefined ? {} : { footer })}
      >
        {children}
      </CompactSheet>
    );
  }
  return (
    <DialogFrame
      open={open}
      onClose={onClose}
      size="sm"
      title={title ?? null}
      {...(label === undefined ? {} : { label })}
      {...(dialogWidth === undefined ? {} : { width: dialogWidth })}
      dismissible={dismissible}
      ownScroll={true}
      testID={testID}
    >
      {children}
      {hasContent(footer) ? <View style={DIALOG_FOOTER}>{footer}</View> : null}
    </DialogFrame>
  );
}

export type RouteSheetProps = {
  /** The accessible name: the screen inside draws its own bar and heading. */
  label: string;
  /** False while another route stands over this one: the sheet is out of sight and keeps its place. */
  inFront: boolean;
  /** Leaves the route. Called once, when the sheet has gone down. */
  onLeave: () => void;
  testID: string;
  /** The screen, given what its own close control calls. */
  children: (close: () => void) => ReactNode;
};

/**
 * The sheet of a route that is one at compact, where the navigator draws none (D-972): C-Sheet's
 * frame, grabber and scrim at full height over the page the route was opened from. It stands for as
 * long as its route does, so the sheets of the screen inside open over it and do not close it.
 */
export function RouteSheet({
  label,
  inFront,
  onLeave,
  testID,
  children,
}: RouteSheetProps): JSX.Element {
  const [open, setOpen] = useState(true);
  const leave = useRef(onLeave);
  useEffect(() => {
    leave.current = onLeave;
  }, [onLeave]);
  useEffect(() => {
    if (open) return undefined;
    const timer = setTimeout(() => {
      leave.current();
    }, motion.duration.sheet);
    return () => {
      clearTimeout(timer);
    };
  }, [open]);
  const close = (): void => {
    setOpen(false);
  };
  return (
    <CompactSheet
      open={open}
      covered={!inFront}
      onClose={close}
      label={label}
      detents={FULL_ONLY}
      dismissible={true}
      holdsScreen={true}
      testID={testID}
    >
      {/* The sheet starts under the window's top inset, so the screen inside keeps none of its own. */}
      <TopInsetTaken taken={true}>{children(close)}</TopInsetTaken>
    </CompactSheet>
  );
}
