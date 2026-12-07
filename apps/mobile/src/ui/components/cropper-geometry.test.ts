import { describe, expect, it } from 'vitest';

import {
  CROP_KEY_MOVE_SHARE,
  CROP_KEY_ZOOM_STEP,
  CROP_MAX_ZOOM,
  clampView,
  coverScale,
  cropRect,
  frameFor,
  isCropKey,
  keyStep,
  moveView,
  viewFromCrop,
  zoomView,
} from './cropper-geometry';
import type { CropFrame, CropImage, CropRectPx, CropView } from './cropper-geometry';

const CENTERED: CropView = { zoom: 1, offsetX: 0, offsetY: 0 };
/** A landscape photo: fixture sizes, not a real picture. */
const WIDE: CropImage = { width: 2000, height: 1500 };
const TALL: CropImage = { width: 1080, height: 1350 };
const SQUARE_360 = frameFor('square', 360);
const PORTRAIT_360 = frameFor('portrait', 360);

describe('cropper geometry', () => {
  it('the constants', () => {
    expect(CROP_MAX_ZOOM).toBe(4);
    expect(CROP_KEY_ZOOM_STEP).toBe(1.1);
    expect(CROP_KEY_MOVE_SHARE).toBe(0.01);
  });

  it('frames', () => {
    expect(frameFor('square', 360)).toEqual({ width: 360, height: 360 });
    expect(frameFor('portrait', 360)).toEqual({ width: 360, height: 450 });
  });

  it('the start covers the frame', () => {
    expect(coverScale(WIDE, SQUARE_360)).toBe(0.24);
    expect(cropRect(CENTERED, WIDE, SQUARE_360)).toEqual({
      x: 250,
      y: 0,
      width: 1500,
      height: 1500,
    });
    // A photo of the frame's own shape is taken whole.
    expect(coverScale(TALL, PORTRAIT_360)).toBeCloseTo(1 / 3, 10);
    expect(cropRect(CENTERED, TALL, PORTRAIT_360)).toEqual({
      x: 0,
      y: 0,
      width: 1080,
      height: 1350,
    });
  });

  it('the photo cannot leave the frame', () => {
    // At zoom 1 the wide photo is 480 by 360 points in a 360 square: 60 of reach sideways, none up.
    expect(clampView({ zoom: 1, offsetX: 1000, offsetY: 1000 }, WIDE, SQUARE_360)).toEqual({
      zoom: 1,
      offsetX: 60,
      offsetY: 0,
    });
    expect(clampView({ zoom: 1, offsetX: -1000, offsetY: -1000 }, WIDE, SQUARE_360)).toEqual({
      zoom: 1,
      offsetX: -60,
      offsetY: 0,
    });
    // At the far reach the frame's edge is the photo's edge.
    expect(cropRect({ zoom: 1, offsetX: 1000, offsetY: 0 }, WIDE, SQUARE_360).x).toBe(0);
    expect(cropRect({ zoom: 1, offsetX: -1000, offsetY: 0 }, WIDE, SQUARE_360).x).toBe(500);
    // The zoom keeps to its range.
    expect(clampView({ zoom: 0.5, offsetX: 0, offsetY: 0 }, WIDE, SQUARE_360).zoom).toBe(1);
    expect(clampView({ zoom: 9, offsetX: 0, offsetY: 0 }, WIDE, SQUARE_360).zoom).toBe(4);
    expect(clampView({ zoom: Number.NaN, offsetX: 0, offsetY: 0 }, WIDE, SQUARE_360).zoom).toBe(1);
    // An offset that is no number stands at an edge, never nowhere.
    const lost = clampView({ zoom: 2, offsetX: Number.NaN, offsetY: 0 }, WIDE, SQUARE_360);
    expect(Number.isFinite(lost.offsetX)).toBe(true);
    // A larger photo has more reach: at zoom 2 it is 960 by 720.
    expect(clampView({ zoom: 2, offsetX: 1000, offsetY: -1000 }, WIDE, SQUARE_360)).toEqual({
      zoom: 2,
      offsetX: 300,
      offsetY: -180,
    });
  });

  it('round trip', () => {
    const cases: readonly { crop: CropRectPx; image: CropImage; frame: CropFrame }[] = [
      { crop: { x: 250, y: 0, width: 1500, height: 1500 }, image: WIDE, frame: SQUARE_360 },
      { crop: { x: 540, y: 675, width: 540, height: 675 }, image: TALL, frame: PORTRAIT_360 },
      { crop: { x: 37, y: 411, width: 620, height: 620 }, image: TALL, frame: SQUARE_360 },
    ];
    for (const { crop, image, frame } of cases) {
      const back = cropRect(viewFromCrop(crop, image, frame), image, frame);
      for (const side of ['x', 'y', 'width', 'height'] as const) {
        expect(
          Math.abs(back[side] - crop[side]),
          `${side} of ${JSON.stringify(crop)}`,
        ).toBeLessThanOrEqual(1);
      }
    }
    // The lower right quarter of a 4:5 photo is zoom 2, pushed as far up and left as it goes.
    expect(viewFromCrop({ x: 540, y: 675, width: 540, height: 675 }, TALL, PORTRAIT_360)).toEqual({
      zoom: 2,
      offsetX: -180,
      offsetY: -225,
    });
    // A crop smaller than the zoom allows is shown at the most zoom.
    expect(viewFromCrop({ x: 0, y: 0, width: 10, height: 10 }, WIDE, SQUARE_360).zoom).toBe(4);
    // A crop with no area starts over.
    expect(viewFromCrop({ x: 0, y: 0, width: 0, height: 0 }, WIDE, SQUARE_360)).toEqual(CENTERED);
  });

  it('keys', () => {
    // The wide photo is 480 points across at zoom 1: an arrow moves it 4.8.
    const right = keyStep(CENTERED, 'ArrowRight', WIDE, SQUARE_360);
    expect(right.offsetX).toBeCloseTo(4.8, 10);
    expect(right.offsetY).toBe(0);
    expect(keyStep(CENTERED, 'ArrowLeft', WIDE, SQUARE_360).offsetX).toBeCloseTo(-4.8, 10);
    // Up and down move by the same step, where the photo has the reach: at zoom 2 it is 960 across.
    const zoomed: CropView = { zoom: 2, offsetX: 0, offsetY: 0 };
    expect(keyStep(zoomed, 'ArrowDown', WIDE, SQUARE_360).offsetY).toBeCloseTo(9.6, 10);
    expect(keyStep(zoomed, 'ArrowUp', WIDE, SQUARE_360).offsetY).toBeCloseTo(-9.6, 10);
    // Plus and its unshifted key multiply the zoom; minus divides it.
    expect(keyStep(CENTERED, '+', WIDE, SQUARE_360).zoom).toBeCloseTo(1.1, 10);
    expect(keyStep(CENTERED, '=', WIDE, SQUARE_360).zoom).toBeCloseTo(1.1, 10);
    expect(keyStep(zoomed, '-', WIDE, SQUARE_360).zoom).toBeCloseTo(2 / 1.1, 10);
    // At the ends of the range a key changes nothing.
    expect(keyStep(CENTERED, '-', WIDE, SQUARE_360)).toEqual(CENTERED);
    expect(keyStep({ zoom: 4, offsetX: 0, offsetY: 0 }, '+', WIDE, SQUARE_360).zoom).toBe(4);
    // An arrow at the photo's edge stays there.
    expect(
      keyStep({ zoom: 1, offsetX: 60, offsetY: 0 }, 'ArrowRight', WIDE, SQUARE_360).offsetX,
    ).toBe(60);
    expect(isCropKey('ArrowLeft')).toBe(true);
    expect(isCropKey('=')).toBe(true);
    expect(isCropKey('Enter')).toBe(false);
  });

  it('zooming keeps the middle of the frame', () => {
    const from: CropView = { zoom: 2, offsetX: 100, offsetY: -50 };
    const before = cropRect(from, WIDE, SQUARE_360);
    const after = cropRect(zoomView(from, 3, WIDE, SQUARE_360), WIDE, SQUARE_360);
    const middle = (crop: CropRectPx): { x: number; y: number } => ({
      x: crop.x + crop.width / 2,
      y: crop.y + crop.height / 2,
    });
    expect(Math.abs(middle(after).x - middle(before).x)).toBeLessThanOrEqual(1);
    expect(Math.abs(middle(after).y - middle(before).y)).toBeLessThanOrEqual(1);
    expect(after.width).toBeLessThan(before.width);
    // Zooming out brings the photo back inside its reach.
    expect(zoomView({ zoom: 2, offsetX: 300, offsetY: 0 }, 1, WIDE, SQUARE_360)).toEqual({
      zoom: 1,
      offsetX: 60,
      offsetY: 0,
    });
    expect(moveView(CENTERED, 40, 40, WIDE, SQUARE_360)).toEqual({
      zoom: 1,
      offsetX: 40,
      offsetY: 0,
    });
  });

  it('the crop stays inside the image', () => {
    const images: readonly CropImage[] = [
      WIDE,
      TALL,
      { width: 720, height: 1280 },
      { width: 3, height: 2 },
    ];
    const frames: readonly CropFrame[] = [SQUARE_360, PORTRAIT_360, frameFor('square', 393)];
    const views: readonly CropView[] = [
      CENTERED,
      { zoom: 1, offsetX: 9999, offsetY: 9999 },
      { zoom: 1, offsetX: -9999, offsetY: -9999 },
      { zoom: 1.37, offsetX: 13.3, offsetY: -71.9 },
      { zoom: 4, offsetX: -9999, offsetY: 9999 },
      { zoom: 2.5, offsetX: 0.4, offsetY: 0.6 },
    ];
    for (const image of images) {
      for (const frame of frames) {
        for (const view of views) {
          const crop = cropRect(view, image, frame);
          const name = JSON.stringify({ image, frame, view });
          for (const side of [crop.x, crop.y, crop.width, crop.height]) {
            expect(Number.isInteger(side), name).toBe(true);
          }
          expect(crop.x, name).toBeGreaterThanOrEqual(0);
          expect(crop.y, name).toBeGreaterThanOrEqual(0);
          expect(crop.width, name).toBeGreaterThan(0);
          expect(crop.height, name).toBeGreaterThan(0);
          expect(crop.x + crop.width, name).toBeLessThanOrEqual(image.width);
          expect(crop.y + crop.height, name).toBeLessThanOrEqual(image.height);
        }
      }
    }
    // Before the stage is measured there is no scale: the whole image, and no division by nothing.
    expect(cropRect(CENTERED, WIDE, { width: 0, height: 0 })).toEqual({
      x: 0,
      y: 0,
      width: 2000,
      height: 1500,
    });
  });
});
