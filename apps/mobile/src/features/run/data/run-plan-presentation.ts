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
  | { presentation: 'card'; headerShown: false };

/** Compact: a form sheet with one full-height detent and a visible grabber over the office page; otherwise a page. */
export function runPlanScreenOptions(breakpoint: Breakpoint): RunPlanScreenOptions {
  // SCR-office-slug-run, D-035
  if (breakpoint === 'compact') {
    return {
      presentation: 'formSheet',
      sheetAllowedDetents: [1],
      sheetGrabberVisible: true,
      // C-Sheet's square edge; where a platform ignores it, the system radius stands.
      sheetCornerRadius: 0,
      headerShown: false,
    };
  }
  return { presentation: 'card', headerShown: false };
}
