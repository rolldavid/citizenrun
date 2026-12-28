import { assertNever } from '@citizenrun/shared';
import { useEffect, useId, useState, useSyncExternalStore } from 'react';
import type { JSX, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { subscribeOptimisticFailures } from '@/lib/optimistic-failures';
import type { OptimisticFailure } from '@/lib/optimistic-failures';
import { playHaptic } from '@/ui/haptic';
import type { IconName } from '@/ui/icons';
import { elevationStyle } from '@/ui/elevation';
import { motion, useFade, useRise } from '@/ui/motion';
import { useBottomChromeHeight } from '@/ui/shells/bottom-chrome';
import { useSideChromeWidth } from '@/ui/shells/side-chrome';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import type { Layout } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { radius, size, space, z } from '@/ui/tokens';

import { Icon } from './icon';
import { Pressable } from './pressable';
import { Text } from './text';

type ToastKind = 'success' | 'info' | 'warning' | 'error';

type ToastInput = {
  kind: ToastKind;
  text: string;
  /** The one thing that takes back what the toast tells of. Pressing it takes the toast away. */
  action?: { label: string; onPress: () => void; testID: string };
  /** Called once when the toast goes: its time ran out, another took its place, or it was pressed. */
  onGone?: () => void;
  testID?: string;
};

type ShownToast = ToastInput & {
  /** A new number for each toast, so one that replaces another is drawn afresh. */
  id: number;
  /** True once the hold has run and the toast is fading out. */
  leaving: boolean;
};

// The one toast showing now (MO-toast), for every host. Null when none shows.
let current: ShownToast | null = null;
let lastId = 0;
let hosts = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
const subscribers = new Set<() => void>();

function publish(next: ShownToast | null): void {
  const before = current;
  current = next;
  if (before !== null && before.id !== next?.id) before.onGone?.();
  for (const subscriber of [...subscribers]) subscriber();
}

function subscribe(subscriber: () => void): () => void {
  subscribers.add(subscriber);
  return () => {
    subscribers.delete(subscriber);
  };
}

function getCurrent(): ShownToast | null {
  return current;
}

// The open overlays that draw the toast themselves, the latest last. A dialog and a sheet are laid
// over the whole app, the host's layer with it, so the toast is drawn inside the one on top.
let outlets: readonly string[] = [];

function topOutlet(): string | null {
  return outlets.at(-1) ?? null;
}

function setOutlets(next: readonly string[]): void {
  outlets = next;
  for (const subscriber of [...subscribers]) subscriber();
}

function stopTimer(): void {
  if (timer !== null) {
    clearTimeout(timer);
    timer = null;
  }
}

/** Takes the toast away at once, when what it tells of is no longer so. */
export function hideToast(testID: string): void {
  if (current?.testID !== testID) return;
  stopTimer();
  publish(null);
}

/**
 * Shows one toast: it rises in, holds and fades out (MO-toast). A toast that is showing is replaced,
 * and its time starts again. An `error` or a `warning` plays the warning haptic. Without a mounted
 * `ToastHost` nothing happens.
 */
export function showToast(input: ToastInput): void {
  if (hosts === 0) return;
  stopTimer();
  lastId += 1;
  const shown: ShownToast = { ...input, id: lastId, leaving: false };
  if (isUrgent(input.kind)) {
    playHaptic('warning');
  }
  publish(shown);
  timer = setTimeout(() => {
    publish({ ...shown, leaving: true });
    timer = setTimeout(() => {
      timer = null;
      publish(null);
    }, motion.duration.fade);
  }, motion.duration.toastHold);
}

/** A failure or a warning interrupts and is felt; a confirmation or a fact waits its turn. */
function isUrgent(kind: ToastKind): boolean {
  return kind === 'warning' || kind === 'error';
}

function iconOf(kind: ToastKind): IconName {
  switch (kind) {
    case 'success':
      return 'check';
    case 'info':
      return 'info';
    case 'warning':
      return 'warning';
    case 'error':
      return 'error';
    default:
      return assertNever(kind);
  }
}

const LAYER: ViewStyle = { position: 'absolute', alignItems: 'center', zIndex: z.toast };
const SHEET_ANCHOR: ViewStyle = { height: 0, zIndex: z.toast };
const TOAST: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x2,
  maxWidth: size.toastMax,
  borderRadius: radius.control,
  paddingVertical: space.x3,
  paddingHorizontal: space.x4,
};
const WORDS: ViewStyle = { flexShrink: 1 };
// The action's target reaches into the toast's own room, so the toast is no taller for it.
const ACTION: ViewStyle = { marginVertical: -space.x3, marginRight: -space.x3 };
const ACTION_BOX: ViewStyle = {
  minHeight: size.target,
  justifyContent: 'center',
  paddingHorizontal: space.x3,
};

/**
 * Where the layer stands. `shell`: over the app, centered above the bottom chrome on a phone and in
 * the content slot at medium and expanded, right of the rail where one is drawn (PC6A-27) and
 * above the footer of a screen that has one.
 * `screen`: the same place, drawn by a screen that fills the window and brings a theme of its own.
 * `window`: inside an overlay that covers the window, centered in it. `sheet`: with a sheet on a
 * phone, over its top edge or, on a tall sheet, above its footer.
 */
type ToastPlace = 'shell' | 'screen' | 'window' | 'sheet';

type Chrome = {
  bottomChrome: number;
  bottomInset: number;
  leftInset: number;
  rightInset: number;
  rail: number;
  /** In a sheet: how far over the outlet the sheet's top edge is, 0 when the toast stands at the outlet. */
  lift: number;
};

function placeOf(place: ToastPlace, layout: Layout, chrome: Chrome): ViewStyle {
  const sides: ViewStyle = { left: 0, right: 0, paddingHorizontal: layout.gutter };
  if (place === 'sheet') {
    // The sheet's outlet is as wide as its content, which keeps clear of the gutter and the side
    // insets; the toast is centered on the sheet, which is as wide as the window.
    return {
      left: -(layout.gutter + chrome.leftInset),
      right: -(layout.gutter + chrome.rightInset),
      paddingHorizontal: layout.gutter,
      bottom: chrome.lift > 0 ? chrome.lift + space.x4 : 0,
    };
  }
  // A screen that fills the window stands where the app does.
  const overApp = place === 'shell' || place === 'screen';
  // A screen's footer stays at the bottom of its column at every width: the toast stands above
  // it, so it never lies over the footer's button. An overlay covers the footer.
  const wideBottom = (overApp ? chrome.bottomChrome : 0) + space.x6;
  switch (layout.breakpoint) {
    case 'compact': {
      // An overlay covers the tab bar and the footer: the toast stands above the bottom inset.
      const covered = overApp && chrome.bottomChrome > 0;
      return { ...sides, bottom: (covered ? chrome.bottomChrome : chrome.bottomInset) + space.x4 };
    }
    case 'medium':
    case 'expanded':
      return { ...sides, left: overApp ? chrome.rail : 0, bottom: wideBottom };
    default:
      return assertNever(layout.breakpoint);
  }
}

function ToastView({ toast }: { toast: ShownToast }): JSX.Element {
  const theme = useTheme();
  // MO-toast: it arrives as an incoming message does, a short rise as it fades in, and leaves by
  // the fade alone. It is drawn at its start first, so the rise has somewhere to come from.
  const [risen, setRisen] = useState(false);
  const rise = useRise(risen, motion.distance.riseIncoming, motion.duration.fade);
  const leave = useFade(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      setRisen(true);
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, []);
  const urgent = isUrgent(toast.kind);
  const { action } = toast;
  return (
    <Animated.View
      role={urgent ? 'alert' : 'status'}
      aria-live={urgent ? 'assertive' : 'polite'}
      testID={toast.testID ?? 'toast'}
      style={[
        TOAST,
        elevationStyle(theme.name, 'overlay'),
        { backgroundColor: theme.color.inverseBg },
        toast.leaving ? leave : rise,
      ]}
    >
      <Icon name={iconOf(toast.kind)} size="medium" tone="inverse" />
      <View style={WORDS}>
        <Text role="label" tone="inverse">
          {toast.text}
        </Text>
      </View>
      {action === undefined ? null : (
        <View style={ACTION}>
          <Pressable
            role="button"
            label={action.label}
            feedback="move"
            radius={radius.control}
            testID={action.testID}
            onPress={() => {
              action.onPress();
              // What it takes back may have shown a toast of its own.
              if (current?.id !== toast.id) return;
              stopTimer();
              publish(null);
            }}
          >
            <View style={ACTION_BOX}>
              <Text role="bodyStrong" tone="inverse">
                {action.label}
              </Text>
            </View>
          </Pressable>
        </View>
      )}
    </Animated.View>
  );
}

function ToastLayer({ place, lift = 0 }: { place: ToastPlace; lift?: number }): JSX.Element {
  const toast = useSyncExternalStore(subscribe, getCurrent, getCurrent);
  const layout = useBreakpoint();
  const bottomChrome = useBottomChromeHeight();
  const rail = useSideChromeWidth();
  const insets = useSafeAreaInsets();
  return (
    <View
      style={[
        LAYER,
        placeOf(place, layout, {
          bottomChrome,
          bottomInset: insets.bottom,
          leftInset: insets.left,
          rightInset: insets.right,
          rail,
          lift,
        }),
      ]}
      pointerEvents="box-none"
    >
      {toast === null ? null : <ToastView key={toast.id} toast={toast} />}
    </View>
  );
}

/**
 * The toast's place outside the host. C-Dialog's frame and C-Sheet render it, so a toast shown
 * while they are open is drawn above them and inside what a screen reader can reach. The gallery
 * renders it with `place="screen"` inside its own theme provider, as its last child, so the toast
 * takes the theme, the text size and the motion the gallery is set to. Only the outlet on top draws
 * the toast, and the host draws none meanwhile.
 */
export function ToastOutlet({
  place,
  active = true,
  lift = 0,
}: {
  place: 'window' | 'sheet' | 'screen';
  /** False while the overlay is closed. Default true. */
  active?: boolean;
  /**
   * `sheet` only: how far over the outlet the sheet's top edge is, where the window has room for
   * a toast above the sheet; the toast then stands `space.x4` over that edge. Default 0: the toast
   * rises from the outlet.
   */
  lift?: number;
}): JSX.Element | null {
  const id = useId();
  const top = useSyncExternalStore(subscribe, topOutlet, topOutlet);

  useEffect(() => {
    if (!active) return undefined;
    setOutlets([...outlets, id]);
    return () => {
      setOutlets(outlets.filter((outlet) => outlet !== id));
    };
  }, [active, id]);

  if (top !== id) {
    return null;
  }
  // A sheet holds the outlet in its column, above its footer. The toast stands over the sheet
  // where there is room, and covers nothing of it; on a tall sheet it rises from the outlet's
  // line and covers no button.
  return place === 'sheet' ? (
    <View style={SHEET_ANCHOR} pointerEvents="box-none">
      <ToastLayer place={place} lift={lift} />
    </View>
  ) : (
    <ToastLayer place={place} />
  );
}

/**
 * Shows the error toast of an optimistic toggle that was put back, wherever it was pressed. A code
 * that says what to do reads its own sentence; any other failure names the action that did not go
 * through. The toast plays the warning haptic, as every error toast does.
 */
function useOptimisticFailureToast(): void {
  const { t } = useTranslation(['common', 'errors']);
  useEffect(() => {
    // One literal call per code, so the catalog check can read every key.
    const codeText = (code: OptimisticFailure['code']): string | null => {
      if (code === 'daily_limit_reached') return t('errors:daily_limit_reached');
      if (code === 'rate_limited') return t('errors:rate_limited');
      if (code === 'office_retired') return t('errors:office_retired');
      if (code === 'onboarding_incomplete') return t('errors:onboarding_incomplete');
      if (code === 'account_suspended') return t('errors:account_suspended');
      return null;
    };
    const actionText = (action: OptimisticFailure['action']): string => {
      switch (action) {
        case 'follow':
          return t('ui.optimistic.follow');
        case 'unfollow':
          return t('ui.optimistic.unfollow');
        case 'bookmark':
          return t('ui.optimistic.bookmark');
        case 'unbookmark':
          return t('ui.optimistic.unbookmark');
        case 'like':
          return t('ui.optimistic.like');
        case 'unlike':
          return t('ui.optimistic.unlike');
        case 'logOut':
          return t('errors:generic');
        case 'logOutUnconfirmed':
          return t('ui.optimistic.logOutUnconfirmed');
        case 'run':
          return t('ui.optimistic.run');
        case 'repost':
          return t('ui.optimistic.repost');
        case 'unrepost':
          return t('ui.optimistic.unrepost');
        case 'metricsRefresh':
          return t('common:ui.optimistic.metricsRefresh');
        case 'discardPost':
          return t('ui.optimistic.discardPost');
        default:
          return assertNever(action);
      }
    };
    return subscribeOptimisticFailures((failure) => {
      showToast({
        // Nothing went wrong for the person here, and there is nothing to do.
        kind: failure.action === 'logOutUnconfirmed' ? 'info' : 'error',
        text: codeText(failure.code) ?? actionText(failure.action),
        testID: 'toast',
      });
    });
  }, [t]);
}

/**
 * The home of C-Toast: the root layout renders it once, around the app. It draws its children and,
 * above them, the one toast `showToast` asked for: ink, with one icon that carries the kind and
 * never a color. Its one button takes back what the toast tells of. While a dialog or a sheet is
 * open the toast is drawn inside it.
 */
export function ToastHost(props: { children: ReactNode }): JSX.Element {
  const covered = useSyncExternalStore(subscribe, topOutlet, topOutlet) !== null;
  useEffect(() => {
    hosts += 1;
    return () => {
      hosts -= 1;
      if (hosts === 0) {
        stopTimer();
        publish(null);
      }
    };
  }, []);
  useOptimisticFailureToast();

  return (
    <>
      {props.children}
      {covered ? null : <ToastLayer place="shell" />}
    </>
  );
}
