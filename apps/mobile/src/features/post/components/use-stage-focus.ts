import { useLayoutEffect, useState } from 'react';
import type { RefObject } from 'react';
import type { ViewInstance, ViewStyle } from 'react-native';

// Takes the focus and draws no ring: it only gives focus somewhere to stand.
export const FOCUS_REST: ViewStyle = { outlineStyle: 'solid', outlineWidth: 0 };

/**
 * Gives the studio the focus when the stage changes. The control that had it is gone, or is now the
 * next stage's button, and focus left on nothing leaves the keyboard outside the dialog. The studio
 * takes it at its start, so Tab goes on to the stage's first control, unless something in it has
 * taken the focus already. It can hold the focus only until the focus moves on.
 */
export function useStageFocus(
  stage: string,
  root: RefObject<ViewInstance | null>,
  inDialog: boolean,
): { tabIndex?: -1; onBlur?: () => void } {
  const [shown, setShown] = useState(stage);
  // A dialog from the start: it would give its first focus to a button, and open its tooltip.
  const [resting, setResting] = useState(inDialog);
  if (shown !== stage) {
    setShown(stage);
    setResting(true);
  }
  // As the stage is put in place: the dialog gives a focus that is still lost to its first control.
  useLayoutEffect(() => {
    // On the web, whose element has attributes: a phone's view has none, and no focus to lose.
    const host: unknown = root.current;
    if (!resting || typeof host !== 'object' || host === null || !('setAttribute' in host)) return;
    const element = host as HTMLElement; // only a browser's element has the method
    if (!element.contains(element.ownerDocument.activeElement)) element.focus();
  }, [resting, shown, root]);
  return resting
    ? {
        tabIndex: -1,
        onBlur: () => {
          setResting(false);
        },
      }
    : {};
}
