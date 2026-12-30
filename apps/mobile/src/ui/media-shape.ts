import type { ViewStyle } from 'react-native';

import { size } from './tokens';

/** The highest a picture in a thread stands. */
const HEIGHT_MOST = 7 * size.target;
/** Beyond these shapes a picture is cut: nothing narrower or flatter could be recognized. */
const NARROWEST = 9 / 20;
const FLATTEST = 3;
const SQUARE = 1;

/**
 * The box of a photo or a video in a thread, by its own shape, known before anything of it has loaded:
 * as wide as its room, or as high as a picture may be. One whose size nobody says is square.
 */
export function mediaShape(
  width: number | null,
  height: number | null,
): Pick<ViewStyle, 'aspectRatio' | 'maxWidth'> {
  const own = width === null || height === null || height === 0 ? SQUARE : width / height;
  const aspectRatio = Math.min(Math.max(own, NARROWEST), FLATTEST);
  return { aspectRatio, maxWidth: Math.round(HEIGHT_MOST * aspectRatio) };
}
