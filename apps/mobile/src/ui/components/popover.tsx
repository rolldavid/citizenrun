import { useCallback, useEffect, useRef, useState } from 'react';
import type { ComponentRef, JSX, ReactNode, RefObject } from 'react';
import { Modal, Pressable as NativePressable, ScrollView, View } from 'react-native';
import type { HostInstance, ViewInstance, ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { head } from '@/platform/head';
import { elevationStyle } from '@/ui/elevation';
import { noteLayer } from '@/lib/opener';
import { focusRingStyle } from '@/ui/focus';
import { useFade } from '@/ui/motion';
import { useWindowBottomInset } from '@/ui/shells/bottom-inset';
import { useWindowTopInset } from '@/ui/shells/top-chrome';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { ShortcutLayerContext, useShortcutLayer } from '@/ui/shortcuts';
import { useTheme } from '@/ui/theme';
import { radius, size, space, z } from '@/ui/tokens';

import { usePresence } from './dialog';
import { passFocusIntoFrame, tabStopsOf, wrapTab } from './dialog-focus';
import { isElement } from './focus-rest';
import { placePopover } from './popover-placement';
import type { PopoverPlacement, Rect } from './popover-placement';

export type PopoverProps = {
  open: boolean;
  onClose: () => void;
  /** The control the popover stands by. */
  anchor: RefObject<HostInstance | null>;
  /** Default 'below-start'. It turns to the other side when it would leave the window. */
  placement?: PopoverPlacement;
  /** Default the anchor's width; never under `size.popoverMin`. */
  width?: number;
  /**
   * Default true. False for a list of rows, which reach its edges; 'rows' for a list that keeps a
   * small margin round its rows, as the account menu does.
   */
  padded?: boolean | 'rows';
  /** The accessible name. */
  label: string;
  testID: string;
  children: ReactNode;
};

/** One open popover. A fresh object per opening, so two popovers that share a close function stay apart. */
type OpenPopover = { close: () => void };

// The popover open now. One is open at a time.
const registry: { open: OpenPopover | null } = { open: null };

/** Registers an open popover and closes the one that was open before it. Returns the unregister function. */
function openPopover(close: () => void): () => void {
  const before = registry.open;
  const entry: OpenPopover = { close };
  registry.open = entry;
  before?.close();
  return () => {
    // A popover that was closed by a later one has already lost its place.
    if (registry.open === entry) {
      registry.open = null;
    }
  };
}

/** Registers while `open` is true. */
function useOnePopover(open: boolean, close: () => void): void {
  // The caller's latest close, so a new function each render does not register again.
  const latest = useRef(close);

  useEffect(() => {
    latest.current = close;
  }, [close]);

  useEffect(() => {
    if (!open) return undefined;
    return openPopover(() => {
      latest.current();
    });
  }, [open]);
}

/** Reads where the anchor stands in the window and hands it on; nothing for an anchor not drawn. */
function measureAnchor(
  anchor: RefObject<HostInstance | null>,
  onMeasured: (rect: Rect) => void,
): void {
  anchor.current?.measureInWindow((x, y, width, height) => {
    onMeasured({ x, y, width, height });
  });
}

const ROOT: ViewStyle = { flex: 1 };
// The whole window behind the surface, with no fill: a press on it closes the popover.
const BACKDROP: ViewStyle = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  cursor: 'auto',
};
const SURFACE: ViewStyle = {
  position: 'absolute',
  zIndex: z.popover,
  // What it holds is cut to its corners: a row's fill never crosses them.
  overflow: 'hidden',
};
const PADDED: ViewStyle = { padding: space.x6 };
const PADDED_ROWS: ViewStyle = { padding: space.x2 };
// Takes no room and draws no ring: it only gives focus somewhere to stand.
const FOCUS_REST: ViewStyle = { outlineStyle: 'solid', outlineWidth: 0 };

/** The surface as the page holds it: the first view of the popover's window. Null on a phone. */
function surfaceIn(host: unknown): HTMLElement | null {
  if (!isElement(host)) {
    return null;
  }
  const first = host.firstElementChild;
  return isElement(first) ? first : null;
}

/**
 * A browser lets a script give the focus to a box that scrolls, and the window gives a focus it
 * wraps to the first view that takes one: over a list too long for the window, that is the box that
 * scrolls its rows, which is no stop, has no name and draws no ring. The focus goes on from it to
 * the first stop of the popover. A phone's view is no element, and nothing here does a thing.
 */
function passOnFromScroller(surface: unknown, target: unknown): void {
  if (!isElement(surface) || !isElement(target)) {
    return;
  }
  // A control, and a view the app gave the focus to, say so themselves.
  if (target.hasAttribute('tabindex') || target.hasAttribute('role') || target.tabIndex >= 0) {
    return;
  }
  // After the window has finished placing the focus: it reads where the focus is as it goes.
  queueMicrotask(() => {
    const first = tabStopsOf(surface).find((stop) => stop !== target);
    first?.focus();
  });
}

/**
 * C-Popover: a small surface beside the control that opened it. `surface` with the overlay shadow,
 * rounded as a card, or as a control where it holds a list of rows; no rule, no arrow and no
 * scrim. It stands `space.x2` from its anchor on the
 * side asked for, turns to the other side where it would leave the window, and scrolls what the
 * window cannot hold. It fades in and out and nothing else of it moves. One popover is open at a
 * time; `Esc` and a press outside close it.
 */
export function Popover({
  open,
  onClose,
  anchor,
  placement = 'below-start',
  width,
  padded = true,
  label,
  testID,
  children,
}: PopoverProps): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  const insets = useSafeAreaInsets();
  const windowTop = useWindowTopInset();
  const windowBottom = useWindowBottomInset();
  const { mounted, shown } = usePresence(open);
  const modal = useRef<ComponentRef<typeof Modal>>(null);
  const [anchorRect, setAnchorRect] = useState<Rect | null>(null);
  const [contentHeight, setContentHeight] = useState<number | null>(null);
  const [wasOpen, setWasOpen] = useState(open);
  useOnePopover(open, onClose);
  const layer = useShortcutLayer(open);
  // A popover that holds no control holds the focus itself, with the ring of any stop (DS-focus).
  const [holdsFocus, setHoldsFocus] = useState(false);
  const windowRef = useRef<ViewInstance | null>(null);
  const holdWindow = useCallback((root: ViewInstance | null) => {
    windowRef.current = root;
    const host: unknown = root;
    if (!isElement(host)) {
      return () => undefined;
    }
    noteLayer(host);
    // With no control to go to, Tab would leave for the views that only hold the focus.
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) {
        return;
      }
      const surface = surfaceIn(host);
      if (surface !== null && tabStopsOf(host).length === 0 && wrapTab(host, surface, false)) {
        event.preventDefault();
      }
    };
    host.addEventListener('keydown', onKey);
    return () => {
      host.removeEventListener('keydown', onKey);
      windowRef.current = null;
    };
  }, []);
  // The window gives a focus it wraps to the last view that takes one, which is the backdrop: the
  // keyboard never stops there, so the focus goes on to the last stop of the popover.
  const onBackdropFocus = (): void => {
    const surface = surfaceIn(windowRef.current);
    if (surface === null) {
      return;
    }
    // After the window has finished placing the focus: it reads where the focus is as it goes.
    queueMicrotask(() => {
      if (surface.ownerDocument.activeElement !== surface) {
        passFocusIntoFrame(surface);
      }
    });
  };

  // Each opening measures its anchor again: the page may have moved it since the last one.
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setAnchorRect(null);
    }
  }

  // On opening, and again whenever the window changes size while it is open.
  useEffect(() => {
    if (open) {
      measureAnchor(anchor, setAnchorRect);
    }
  }, [open, anchor, layout.width, layout.height]);

  // The window the popover may stand in: what the safe-area insets leave of it.
  const safe = {
    width: layout.width - insets.left - insets.right,
    height: layout.height - windowTop - windowBottom,
  };
  const margin = layout.gutter;
  const surfaceWidth = Math.min(
    Math.max(width ?? anchorRect?.width ?? 0, size.popoverMin),
    safe.width - margin * 2,
  );
  // The surface as tall as all it holds.
  const natural = contentHeight;
  const placed =
    anchorRect === null || natural === null
      ? null
      : placePopover({
          anchor: { ...anchorRect, x: anchorRect.x - insets.left, y: anchorRect.y - windowTop },
          content: { width: surfaceWidth, height: natural },
          window: safe,
          placement,
          gap: space.x2,
          margin,
        });
  // Laid out unseen until its place is known, so the fade has somewhere to start.
  const fade = useFade(shown && placed !== null);

  return (
    <>
      <Modal
        ref={modal}
        transparent={true}
        animationType="none"
        statusBarTranslucent={true}
        navigationBarTranslucent={true}
        visible={mounted}
        onRequestClose={onClose}
        // A phone may give the anchor's place before its layout settles: it is read again once the
        // popover's own window is up.
        onShow={() => {
          measureAnchor(anchor, setAnchorRect);
        }}
      >
        <View ref={holdWindow} style={ROOT}>
          {/* The surface comes first, so focus starts inside it. */}
          <Animated.View
            role="dialog"
            aria-modal={true}
            aria-label={label}
            accessibilityViewIsModal={true}
            onAccessibilityEscape={onClose}
            testID={testID}
            onFocus={(event) => {
              if (event.target === event.currentTarget) {
                setHoldsFocus(true);
              } else {
                passOnFromScroller(event.currentTarget, event.target);
              }
            }}
            onBlur={(event) => {
              if (event.target === event.currentTarget) setHoldsFocus(false);
            }}
            style={[
              SURFACE,
              holdsFocus ? focusRingStyle(theme, radius.none) : null,
              {
                backgroundColor: theme.color.surface,
                // A box of text is a card; a list of rows takes the control radius.
                borderRadius:
                  padded === 'rows' ? radius.row : padded ? radius.card : radius.control,
                ...elevationStyle(theme.name, 'overlay'),
                width: surfaceWidth,
                top: (placed?.top ?? 0) + windowTop,
                left: (placed?.left ?? 0) + insets.left,
              },
              placed === null ? null : { maxHeight: placed.maxHeight },
              fade,
            ]}
          >
            <ScrollView
              scrollEnabled={placed !== null && natural !== null && natural > placed.maxHeight}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={padded === 'rows' ? PADDED_ROWS : padded ? PADDED : null}
              onContentSizeChange={(_width, height) => {
                setContentHeight(height);
              }}
              showsVerticalScrollIndicator={false}
            >
              {/* What the popover holds registers its shortcuts in the popover's layer. */}
              <ShortcutLayerContext.Provider value={layer}>
                {children}
              </ShortcutLayerContext.Provider>
            </ScrollView>
            {/* Focus starts on the first thing inside that takes it. A popover that holds no such
              thing gives it this place, so focus is inside the popover and never on the window
              behind it. */}
            <View
              tabIndex={-1}
              accessible={false}
              importantForAccessibility="no"
              style={FOCUS_REST}
            />
          </Animated.View>
          <NativePressable
            accessible={false}
            focusable={false}
            tabIndex={-1}
            testID={`${testID}-backdrop`}
            style={BACKDROP}
            onFocus={onBackdropFocus}
            // The caller's function takes nothing: the press event stays here.
            onPress={() => {
              onClose();
            }}
          />
        </View>
      </Modal>
      <head.ModalLayer target={modal} visible={mounted} />
    </>
  );
}
