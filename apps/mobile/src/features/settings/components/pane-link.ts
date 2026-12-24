import { useIsFocused } from 'expo-router';
import { createContext, useContext, useEffect } from 'react';
import type { RefObject } from 'react';
import type { TextInstance } from 'react-native';

import { focusTarget } from '@/ui/focus';

/** What the page at the right tells the settings list beside it. */
export type PaneLink = {
  /** The page in front, and whether it holds a change that is not saved; null when it leaves. */
  report: (page: { title: RefObject<TextInstance | null>; unsaved: boolean } | null) => void;
  /** Whether the page in front holds a change that is not saved. */
  isUnsaved: () => boolean;
  /** Moves the focus to the title of the page in front. */
  focusTitle: () => void;
};

export function newPaneLink(): PaneLink {
  let shown: Parameters<PaneLink['report']>[0] = null;
  return {
    report: (page) => {
      shown = page;
    },
    isUnsaved: () => shown?.unsaved === true,
    focusTitle: () => {
      const title = shown?.title.current ?? null;
      if (title !== null) {
        focusTarget(title);
      }
    },
  };
}

/** The link between the two panes; null where a page is a screen of its own. */
export const PaneLinkContext = createContext<PaneLink | null>(null);

/** Tells the list what the page in front is titled and whether it holds an unsaved change. */
export function usePaneReport(title: RefObject<TextInstance | null>, unsaved: boolean): void {
  const link = useContext(PaneLinkContext);
  // A page another one covers stays mounted: only the one in front speaks.
  const focused = useIsFocused();
  useEffect(() => {
    if (link === null || !focused) {
      return undefined;
    }
    link.report({ title, unsaved });
    return () => {
      link.report(null);
    };
  }, [link, focused, title, unsaved]);
}
