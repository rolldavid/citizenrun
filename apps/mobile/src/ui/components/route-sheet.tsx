import { useEffect, useRef, useState } from 'react';
import type { JSX, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { elevationStyle } from '@/ui/elevation';
import { useKeyboardCover } from '@/ui/keyboard';
import { motion, useFade, useSheetRise } from '@/ui/motion';
import { useCoverShell } from '@/ui/shells/shell-cover';
import { TopInsetTaken, useWindowTopInset } from '@/ui/shells/top-chrome';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { ShortcutLayerContext, useShortcutLayer } from '@/ui/shortcuts';
import { useTheme } from '@/ui/theme';
import { radius } from '@/ui/tokens';

import { usePresence } from './dialog';
import { useRouteDialogFocus } from './dialog-focus';
import { Pressable } from './pressable';
import { SHEET_PARTS } from './sheet';
import { ToastOutlet } from './toast';

// Apart from C-Sheet, so that only the route that is a sheet loads it.

const { SCRIM, FRAME, GRABBER_ROW, GRABBER, GRABBER_DRAWN, CONTENT_FILLS } = SHEET_PARTS;

// The screen inside a route's sheet paints its own ground to the frame's edges, so the corners cut it.
const HOLDS_SCREEN: ViewStyle = { overflow: 'hidden' };
// A route's sheet stands over the whole window, and its page form in the room the shell gives it.
const ROUTE_SHEET: ViewStyle = {
  position: 'absolute',
  right: 0,
  bottom: 0,
  left: 0,
  justifyContent: 'flex-end',
};
const ROUTE_PAGE: ViewStyle = { flex: 1 };
// Out of sight and of reach, with all it holds kept as it was.
const COVERED: ViewStyle = { display: 'none' };

export type RouteSheetProps = {
  /** The accessible name: the screen inside draws its own bar and heading. */
  label: string;
  /** True for the sheet, false for the page the route is on a wider window. */
  sheet: boolean;
  /** False while another route stands over this one: the sheet is out of sight and keeps its place. */
  inFront: boolean;
  /** Leaves the route. Called once: by a sheet when it has gone down, by a page at once. */
  onLeave: () => void;
  testID: string;
  /** The screen, given what its own close control calls. */
  children: (close: () => void) => ReactNode;
};

/**
 * The frame of a route that is a sheet at compact, where the navigator draws none, and a page wider
 * (D-972): as a sheet, C-Sheet's frame, grabber and scrim at full height over the page the route was
 * opened from. Both forms are the same views in the same places, so a window that changes its width
 * keeps the screen inside as it is, with what was typed, where it was scrolled to and the focus. For
 * that the sheet stands in the route itself and not in a window of its own, over the bars of the
 * shell; the sheets and dialogs of the screen open in theirs, over it, and do not close it.
 */
export function RouteSheet({
  label,
  sheet,
  inFront,
  onLeave,
  testID,
  children,
}: RouteSheetProps): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  const windowTop = useWindowTopInset();
  const { t } = useTranslation('common');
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
    if (sheet) setOpen(false);
    else onLeave();
  };

  const stands = sheet && inFront;
  useCoverShell(stands);
  const { shown } = usePresence(open, motion.duration.sheet);
  // A page is where a sheet that is up is, so turning one into the other moves nothing.
  const rise = useSheetRise(shown || !sheet);
  const fade = useFade(shown || !sheet);
  const layer = useShortcutLayer(open && stands);
  const { covered, onLayout } = useKeyboardCover(stands);
  const root = useRef<ViewInstance>(null);
  const onScrimFocus = useRouteDialogFocus(root, stands, close);

  return (
    <View
      ref={root}
      onLayout={onLayout}
      style={
        sheet
          ? [
              ROUTE_SHEET,
              // From the top of the window, over the bar the shell keeps there.
              { top: layout.freeHeight - layout.height, paddingTop: windowTop },
              covered === 0 ? null : { paddingBottom: covered },
              inFront ? null : COVERED,
            ]
          : ROUTE_PAGE
      }
    >
      <Animated.View
        {...(sheet
          ? { role: 'dialog' as const, 'aria-modal': true, 'aria-label': label, testID }
          : {})}
        accessibilityViewIsModal={sheet}
        style={[
          sheet
            ? [
                FRAME,
                { height: '100%' },
                elevationStyle(theme.name, 'overlay'),
                { ...HOLDS_SCREEN, backgroundColor: theme.color.bg },
              ]
            : ROUTE_PAGE,
          rise,
        ]}
      >
        {sheet ? (
          <View style={GRABBER_ROW}>
            <Pressable
              role="button"
              label={t('ui.sheet.close')}
              testID={`${testID}-grabber`}
              drawn={GRABBER_DRAWN}
              radius={radius.full}
              onPress={close}
            >
              <View style={[GRABBER, { backgroundColor: theme.color.rule }]} />
            </Pressable>
          </View>
        ) : null}
        {/* What the screen holds registers its shortcuts in the sheet's layer. */}
        <ShortcutLayerContext.Provider value={sheet ? layer : layer - 1}>
          <View style={CONTENT_FILLS}>
            {/* The sheet starts under the window's top inset, so the screen in it keeps none. */}
            <TopInsetTaken taken={sheet}>{children(close)}</TopInsetTaken>
          </View>
        </ShortcutLayerContext.Provider>
        {sheet ? (
          <View>
            {/* The frame keeps no room at its foot, so the toast keeps its own over the window's edge. */}
            <ToastOutlet place="window" active={open && inFront} />
          </View>
        ) : null}
      </Animated.View>
      {sheet ? (
        <Animated.View style={[SCRIM, { backgroundColor: theme.color.scrim }, fade]}>
          <Pressable
            role="button"
            label={t('ui.close')}
            feedback="none"
            // Focus stays inside the frame: a pointer presses the scrim, the keyboard has Escape.
            focusable={false}
            onFocusChange={onScrimFocus}
            testID={`${testID}-scrim`}
            onPress={close}
          >
            <View style={{ width: layout.width }} />
          </Pressable>
        </Animated.View>
      ) : null}
    </View>
  );
}
