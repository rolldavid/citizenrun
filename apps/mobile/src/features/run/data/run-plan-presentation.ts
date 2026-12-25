import { links } from '@/platform/links';
import type { Breakpoint } from '@/ui/shells/use-breakpoint';

export type { Breakpoint } from '@/ui/shells/use-breakpoint';

/** The options the office stack gives the `run` screen; declared here so no navigation library is imported outside `expo-router`. */
export type RunPlanScreenOptions =
  | {
      presentation: 'formSheet';
      sheetAllowedDetents: number[];
      sheetGrabberVisible: true;
      sheetCornerRadius: number;
      headerShown: false;
    }
  | { presentation: 'transparentModal'; animation: 'none'; headerShown: false }
  | { presentation: 'card'; headerShown: false };

/**
 * Compact: a sheet at full height with a visible grabber over the office page, the system's own on a
 * phone and the screen's own on the web; otherwise a page.
 */
export function runPlanScreenOptions(breakpoint: Breakpoint): RunPlanScreenOptions {
  // SCR-office-slug-run, D-035, D-972
  if (breakpoint !== 'compact') {
    return { presentation: 'card', headerShown: false };
  }
  if (links.routeSheet.presentation === 'transparentModal') {
    return { presentation: 'transparentModal', animation: 'none', headerShown: false };
  }
  return {
    presentation: 'formSheet',
    sheetAllowedDetents: [1],
    sheetGrabberVisible: true,
    // C-Sheet's square edge; where a platform ignores it, the system radius stands.
    sheetCornerRadius: 0,
    headerShown: false,
  };
}

type Nested = { routes: readonly { name: string }[] };
/** As much of the router's root state as the lookup below reads. */
type RootState = {
  routes: readonly {
    state?: { routes: readonly { key?: string; state?: Nested | undefined }[] } | undefined;
  }[];
};

/**
 * The options of the root stack's route of an office, whose key is `routeKey`. The plan may be opened
 * from any page, and its office is then a route of the root stack with nothing in it but the plan:
 * where the plan draws its own sheet, that route lets the page it was opened from show under it.
 */
export function officeUnderPlanOptions(
  breakpoint: Breakpoint,
  rootState: RootState,
  routeKey: string | undefined,
): { presentation?: 'transparentModal'; animation?: 'none' } {
  if (breakpoint !== 'compact' || links.routeSheet.presentation !== 'transparentModal') {
    return {};
  }
  const office = rootState.routes[0]?.state?.routes.find((route) => route.key === routeKey);
  const inside = office?.state?.routes ?? [];
  return routeKey !== undefined && inside.length === 1 && inside[0]?.name === 'run'
    ? { presentation: 'transparentModal', animation: 'none' }
    : {};
}
