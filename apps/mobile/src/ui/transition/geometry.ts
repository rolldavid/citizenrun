import type { Frame, HeroKind, HeroMode } from './types';

/**
 * How much of the source, from its top, flies: the whole cell for gridToPost, and for cardToPage
 * the top zone that has the target's shape, never more than the source itself.
 */
export function zoneHeight(source: Frame, target: Frame, kind: HeroKind): number {
  if (kind === 'gridToPost' || target.width === 0) return source.height;
  return Math.min(source.height, (source.width * target.height) / target.width);
}

/**
 * The transform that puts `zone` on `to`, about the zone's centre (the origin a view scales about
 * by default). The scale follows the widths.
 */
export function flightTransform(
  zone: Frame,
  to: Frame,
): { translateX: number; translateY: number; scale: number } {
  return {
    translateX: to.x + to.width / 2 - (zone.x + zone.width / 2),
    translateY: to.y + to.height / 2 - (zone.y + zone.height / 2),
    scale: to.width / zone.width,
  };
}

/** True when some part of `frame` with a positive area lies inside the window. */
export function intersectsWindow(frame: Frame, window: { width: number; height: number }): boolean {
  if (frame.width <= 0 || frame.height <= 0) return false;
  const overlapWidth = Math.min(frame.x + frame.width, window.width) - Math.max(frame.x, 0);
  const overlapHeight = Math.min(frame.y + frame.height, window.height) - Math.max(frame.y, 0);
  return overlapWidth > 0 && overlapHeight > 0;
}

/**
 * The form a navigation takes, chosen once before anything moves; the first match wins. The floor
 * switches off the overlay only, never the web's View Transitions.
 */
export function chooseHeroMode(input: {
  reducedMotion: boolean;
  floor: boolean;
  viewTransitionsSupported: boolean;
}): HeroMode {
  if (input.reducedMotion) return 'crossfade';
  if (input.viewTransitionsSupported) return 'viewTransition';
  if (input.floor) return 'crossfade';
  return 'overlay';
}
