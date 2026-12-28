type Sides = { width: number | null; height: number | null };

/** 4:5, the shape of the shared box. */
const BOX_RATIO = 4 / 5;
/** How far a photo's sides may differ, as a share of its width, and still be square. */
const SQUARE_TOLERANCE = 0.01;

/** True for a square photo: its sides are known and equal within 1%. */
export function isSquare({ width, height }: Sides): boolean {
  if (width === null || height === null || width <= 0) {
    return false;
  }
  return Math.abs(width - height) / width <= SQUARE_TOLERANCE;
}

/**
 * The width over the height of the box a post's photos stand in: square where every one of them is,
 * so that no band stands over and under them, and the shared 4:5 otherwise.
 */
export function photosRatio(photos: readonly Sides[]): number {
  return photos.length > 0 && photos.every(isSquare) ? 1 : BOX_RATIO;
}
