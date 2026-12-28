import { useLayoutEffect, useRef } from 'react';
import type { RefObject } from 'react';
import type { ViewInstance } from 'react-native';

import type { PostStudio } from '@/features/post/view-models/create.types';
import { isLost, pageOf } from '@/ui/components/focus-rest';

/**
 * Keeps the focus at work while a slide is made. What held it may go with what it did: a text that
 * is removed, a slide, the panel of the steps, the tools of a box that is no longer selected. It
 * then goes to the button of the steps when these were closed, and to the slide otherwise, before
 * a dialog gives it to its first control. One that is somewhere stays there.
 */
export function useFocusKept(
  { slides, boxId, typingBoxId, positionOpen }: PostStudio,
  slide: RefObject<ViewInstance | null>,
  position: RefObject<ViewInstance | null>,
): void {
  const boxes = slides.reduce((count, one) => count + one.boxes.length, 0);
  const now = `${String(slides.length)}/${String(boxes)}/${boxId ?? ''}`;
  const before = useRef({ now, positionOpen });
  useLayoutEffect(() => {
    const last = before.current;
    before.current = { now, positionOpen };
    const closed = last.positionOpen && !positionOpen;
    // The words being typed take the focus themselves.
    if ((last.now === now && !closed) || typingBoxId !== null) return;
    const page = pageOf(slide.current);
    if (page === null || !isLost(page)) return;
    if (closed) position.current?.focus();
    if (isLost(page)) slide.current?.focus();
  }, [now, position, positionOpen, slide, typingBoxId]);
}
