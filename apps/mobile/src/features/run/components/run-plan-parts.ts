import type { ErrorCode, TFunction } from '@citizenrun/shared';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { FocusEvent, ViewStyle } from 'react-native';

import { useNow } from '@/lib/now';
import { useKeptForm } from '@/ui/components/use-kept-form';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { rule, size, space } from '@/ui/tokens';

import type { PlanData, PresentCtx } from './present-run-plan';

// SCR-office-slug-run: what the plan's blocks share.

export const RUN_NAMESPACES = [
  'run',
  'common',
  'forms',
  'calendar',
  'errors',
  'office',
  'profile',
] as const;

/** What every block of the plan is drawn from. */
export type BlockProps = { data: PlanData; t: TFunction; ctx: PresentCtx };

/** Whether the plan can be changed now, and whether it is shown from the cache with no connection. */
export type WriteState = { writable: boolean; stale: boolean };

// Under what stands above it in a section: a card, a sentence, a row.
export const UNDER: ViewStyle = { marginTop: space.x3 };
// Row cards one under another.
export const ROWS: ViewStyle = { gap: space.x2 };
// A section's source row, on the page's ground under its cards.
export const SOURCE: ViewStyle = { marginTop: space.x1 };

/** The plan's translate function as the presenters take it, with the locale and the time they format for. */
export function useRunPresent(): { t: TFunction; ctx: PresentCtx } {
  const { t, i18n } = useTranslation(RUN_NAMESPACES);
  const now = useNow();
  const locale = i18n.language;
  const ctx = useMemo<PresentCtx>(() => ({ locale, now }), [locale, now]);
  // The typed t accepts catalog keys only; the presenters pass each key as a plain string.
  return { t: t as unknown as TFunction, ctx };
}

/** The sentence of an error code; the one code whose sentence needs a date reads the generic one. */
export function errorSentence(code: ErrorCode | null, t: TFunction): string {
  return code === null || code === 'handle_change_too_soon'
    ? t('errors:generic')
    : t(`errors:${code}`);
}

// The room a focus ring takes outside its control. A scroll area cuts off what leaves it, so the
// area reaches that far past its content on every side, and the content keeps its place.
const RING_ROOM = rule.focus + rule.focusGap;
// A long sheet scrolls inside itself and a short one takes its own height.
const SHRINKS: ViewStyle = { flexGrow: 0, flexShrink: 1, margin: -RING_ROOM };
/** The content of a sheet's scroll area: it stands a focus ring clear of the area's edge. */
export const SHEET_SCROLL_CONTENT: ViewStyle = { padding: RING_ROOM };

/**
 * Keeps a sheet's scroll area from holding the focus (DS-focus). A browser lets a script focus an
 * area that scrolls, and a sheet starts its focus on the first thing in it that takes one. The area
 * gives the focus up, so it goes on to the sheet's first control.
 */
export function passFocusOn(event: FocusEvent): void {
  const area = event.currentTarget;
  if (event.target === area && typeof area !== 'number') {
    area.blur();
  }
}
/** The least a scrolling sheet shows of its content in a short window. */
const LEAST_HEIGHT = size.listRowMin * 3;

/**
 * The style of the scroll area inside one of the plan's sheets. On a phone the sheet gives it the
 * room it has. In the dialog form the frame grows with its content, so the area stops at the
 * window's height less the frame's padding, its title, its footer and the room kept clear round it,
 * and less `reserve`: the height of what the sheet holds under the area.
 */
export function useSheetScroll(open: boolean, reserve = 0): ViewStyle {
  const layout = useBreakpoint();
  if (useKeptForm(open)) {
    return SHRINKS;
  }
  const chrome = layout.gutter * 2 + space.x6 * 2 + space.x4 + space.x12 * 2 + reserve;
  return { ...SHRINKS, maxHeight: Math.max(LEAST_HEIGHT, layout.height - chrome) };
}
