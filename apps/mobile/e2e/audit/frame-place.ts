import { size } from '@citizenrun/shared';

export type Box = { x: number; y: number; width: number; height: number };

/** Two edges that meet may fall a part of a point apart. */
const SLACK = 1;

/**
 * Whether a frame drawn apart from a control stands round that control and not round another: the two
 * have one middle, and the frame reaches no further than the control. A control is never smaller
 * than a full target, so the frame of a small one may be smaller than it by that much and no more.
 */
export function standsRound(frame: Box | null, control: Box | null): boolean {
  if (frame === null || control === null) return false;
  const middleOff = (at: 'x' | 'y', length: 'width' | 'height'): number =>
    Math.abs(frame[at] + frame[length] / 2 - (control[at] + control[length] / 2));
  const isSized = (length: 'width' | 'height'): boolean => {
    const spare = control[length] - frame[length];
    return spare >= -2 * SLACK && spare < size.target;
  };
  return (
    middleOff('x', 'width') <= SLACK &&
    middleOff('y', 'height') <= SLACK &&
    isSized('width') &&
    isSized('height')
  );
}
