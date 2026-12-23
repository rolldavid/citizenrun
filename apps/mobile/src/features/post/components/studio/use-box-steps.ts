import { SLIDE, slideBoxSize, STUDIO_SCALE } from '@citizenrun/cards/slide';
import { SLIDE_WRAP } from '@citizenrun/shared/slide';
import type { SlideBox } from '@citizenrun/shared/slide';
import type { TFunction } from '@citizenrun/shared';
import { useCallback, useEffect, useRef } from 'react';

import type { PostStudio } from '@/features/post/view-models/create.types';
import type { StudioBox } from '@/features/post/view-models/slide-draft';

// Each gesture on a text box as an exact step: what the keyboard, a screen reader's actions and the
// Position panel share. A step never snaps, and says what it did.

export type StepName =
  | 'moveLeft'
  | 'moveRight'
  | 'moveUp'
  | 'moveDown'
  | 'smaller'
  | 'larger'
  | 'turnLeft'
  | 'turnRight'
  | 'narrower'
  | 'wider'
  | 'centre'
  | 'straighten';

/** One step across or down, and a large one, as a share of the canvas. */
const MOVE = { small: 0.01, large: 0.05 };
const GROW = 1.1;
/** Degrees of a turn, which goes to the next multiple of them. */
const TURN = 5;
const PERCENT = 100;
const MIDDLE = 0.5;

/** What a step changes of a box. */
export function boxAfterStep(box: StudioBox, step: StepName, large: boolean): Partial<SlideBox> {
  const move = large ? MOVE.large : MOVE.small;
  switch (step) {
    case 'moveLeft':
      return { x: box.x - move };
    case 'moveRight':
      return { x: box.x + move };
    case 'moveUp':
      return { y: box.y - move };
    case 'moveDown':
      return { y: box.y + move };
    case 'smaller':
      return { scale: Math.max(box.scale / GROW, STUDIO_SCALE.min) };
    case 'larger':
      return { scale: Math.min(box.scale * GROW, STUDIO_SCALE.max) };
    case 'turnLeft':
      return { rotation: (Math.ceil(box.rotation / TURN) - 1) * TURN };
    case 'turnRight':
      return { rotation: (Math.floor(box.rotation / TURN) + 1) * TURN };
    case 'narrower': {
      // From the width its words take, so that the first step shows even where a line may be wider.
      const words = slideBoxSize(box).width - 2 * SLIDE.padding.x * box.scale;
      return { wrap: Math.max(Math.min(box.wrap, words) / GROW, SLIDE_WRAP.min) };
    }
    case 'wider':
      return { wrap: Math.min(box.wrap * GROW, SLIDE_WRAP.max) };
    case 'centre':
      return { x: MIDDLE, y: MIDDLE };
    case 'straighten':
      return { rotation: 0 };
  }
}

/** What a step did, in words. */
export function stepWords(box: StudioBox, step: StepName, t: TFunction): string {
  const percent = (value: number): number => Math.round(value * PERCENT);
  switch (step) {
    case 'moveLeft':
    case 'moveRight':
      if (box.x === MIDDLE) return t('post:studio.announce.centredAcross');
      return t('post:studio.announce.moved', { x: percent(box.x), y: percent(box.y) });
    case 'moveUp':
    case 'moveDown':
      if (box.y === MIDDLE) return t('post:studio.announce.centredDown');
      return t('post:studio.announce.moved', { x: percent(box.x), y: percent(box.y) });
    case 'centre':
      return t('post:studio.announce.moved', { x: percent(box.x), y: percent(box.y) });
    case 'smaller':
    case 'larger':
      return t('post:studio.announce.size', { percent: percent(box.scale) });
    case 'turnLeft':
    case 'turnRight':
    case 'straighten':
      return t('post:studio.announce.turn', { degrees: Math.round(box.rotation) });
    case 'narrower':
    case 'wider':
      return t('post:studio.announce.width', { percent: percent(box.wrap / SLIDE_WRAP.max) });
  }
}

export type StepBox = (id: string, step: StepName, large?: boolean) => void;

/** Steps a box of the slide in view, then says where it is once the view-model has settled it. */
export function useBoxSteps(
  boxes: readonly StudioBox[],
  onBoxChange: PostStudio['onBoxChange'],
  announce: (text: string) => void,
  t: TFunction,
): StepBox {
  const taken = useRef<{ id: string; step: StepName } | null>(null);
  const latest = useRef(boxes);
  useEffect(() => {
    latest.current = boxes;
    const last = taken.current;
    if (last === null) return;
    taken.current = null;
    const box = boxes.find((one) => one.id === last.id);
    if (box !== undefined) announce(stepWords(box, last.step, t));
  }, [announce, boxes, t]);
  return useCallback(
    (id, step, large = false) => {
      const box = latest.current.find((one) => one.id === id);
      if (box === undefined) return;
      taken.current = { id, step };
      onBoxChange(id, boxAfterStep(box, step, large));
    },
    [onBoxChange],
  );
}
