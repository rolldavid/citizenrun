// CARD-run-against, the photo variant: the one statement of which stored photos may fill the slot.

/** The least stored width of an eligible photo, in pixels. */
const MIN_WIDTH = 320;
/** The height-to-width ratios a centred 4:5 crop takes with little lost above the head. */
const MIN_RATIO = 1.25;
const MAX_RATIO = 1.6;

/**
 * True when a stored photo may fill the canvas's photo slot (CARD-run-against): at least 320
 * pixels wide, and between 1.25 and 1.6 times as tall as it is wide, both bounds included. A photo
 * with no known size is never eligible.
 */
export function isEligiblePhoto(photo: { width: number | null; height: number | null }): boolean {
  if (photo.width === null || photo.height === null) {
    return false;
  }
  const ratio = photo.height / photo.width;
  return photo.width >= MIN_WIDTH && ratio >= MIN_RATIO && ratio <= MAX_RATIO;
}
