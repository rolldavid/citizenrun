import { assertNever } from '@citizenrun/shared';

// The arithmetic of C-Cropper, with no view in it. The functions a gesture calls are worklets, so
// the photo follows the same rule on the thread that draws it as on the one that reports its crop.

/** The most the photo is enlarged past the size at which it just covers the frame. */
export const CROP_MAX_ZOOM = 4; // C-Cropper
/** What a press of plus multiplies the zoom by, and a press of minus divides it by. */
export const CROP_KEY_ZOOM_STEP = 1.1; // C-Cropper
/** An arrow press moves the photo by this share of its displayed width. */
export const CROP_KEY_MOVE_SHARE = 0.01; // C-Cropper

export type CropRatio = 'square' | 'portrait';
/** The source image, in its own pixels after orientation. */
export type CropImage = { width: number; height: number };
/** The crop frame, in points. */
export type CropFrame = { width: number; height: number };
/** Zoom 1 is the photo just covering the frame; the offsets are in frame points, 0 being centered. */
export type CropView = { zoom: number; offsetX: number; offsetY: number };
/** A rectangle of the source image, in its pixels. */
export type CropRectPx = { x: number; y: number; width: number; height: number };

/** A key the cropper answers. */
export type CropKey = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown' | '+' | '=' | '-';

const CROP_KEYS: readonly string[] = [
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  '+',
  '=',
  '-',
];

export function isCropKey(key: string): key is CropKey {
  return CROP_KEYS.includes(key);
}

/** The frame in a stage `stageWidth` wide: a square, or four wide by five high. */
export function frameFor(ratio: CropRatio, stageWidth: number): CropFrame {
  return ratio === 'square'
    ? { width: stageWidth, height: stageWidth }
    : { width: stageWidth, height: (stageWidth * 5) / 4 };
}

/** Points to a source pixel at zoom 1: the smallest scale at which the photo covers the frame. */
export function coverScale(image: CropImage, frame: CropFrame): number {
  'worklet';
  if (!(image.width > 0) || !(image.height > 0)) {
    return 0;
  }
  return Math.max(frame.width / image.width, frame.height / image.height);
}

/** The view kept inside its limits: the zoom within its range, and the photo never off the frame. */
export function clampView(view: CropView, image: CropImage, frame: CropFrame): CropView {
  'worklet';
  const cover = coverScale(image, frame);
  const zoom = view.zoom >= 1 ? Math.min(view.zoom, CROP_MAX_ZOOM) : 1;
  // How far the photo's middle may stand from the frame's before an edge of the photo comes inside.
  const reachX = Math.max((image.width * cover * zoom - frame.width) / 2, 0);
  const reachY = Math.max((image.height * cover * zoom - frame.height) / 2, 0);
  const offsetX = view.offsetX >= -reachX ? Math.min(view.offsetX, reachX) : -reachX;
  const offsetY = view.offsetY >= -reachY ? Math.min(view.offsetY, reachY) : -reachY;
  // With no reach the offset is a plain 0, never the negative one.
  return { zoom, offsetX: reachX > 0 ? offsetX : 0, offsetY: reachY > 0 ? offsetY : 0 };
}

/** The view at another zoom, with what stands at the middle of the frame staying there. */
export function zoomView(
  view: CropView,
  zoom: number,
  image: CropImage,
  frame: CropFrame,
): CropView {
  'worklet';
  const from = clampView(view, image, frame);
  const to = zoom >= 1 ? Math.min(zoom, CROP_MAX_ZOOM) : 1;
  const grown = to / from.zoom;
  return clampView(
    { zoom: to, offsetX: from.offsetX * grown, offsetY: from.offsetY * grown },
    image,
    frame,
  );
}

/** The view after the photo is moved by `dx` and `dy` points. */
export function moveView(
  view: CropView,
  dx: number,
  dy: number,
  image: CropImage,
  frame: CropFrame,
): CropView {
  'worklet';
  return clampView(
    { zoom: view.zoom, offsetX: view.offsetX + dx, offsetY: view.offsetY + dy },
    image,
    frame,
  );
}

/** The rectangle of the source image the frame covers: whole pixels, inside the image. */
export function cropRect(view: CropView, image: CropImage, frame: CropFrame): CropRectPx {
  const most = { width: Math.floor(image.width), height: Math.floor(image.height) };
  const held = clampView(view, image, frame);
  const scale = coverScale(image, frame) * held.zoom;
  if (!(scale > 0)) {
    return { x: 0, y: 0, width: Math.max(most.width, 0), height: Math.max(most.height, 0) };
  }
  const width = Math.min(Math.max(Math.round(frame.width / scale), 1), most.width);
  const height = Math.min(Math.max(Math.round(frame.height / scale), 1), most.height);
  const left = ((image.width * scale - frame.width) / 2 - held.offsetX) / scale;
  const top = ((image.height * scale - frame.height) / 2 - held.offsetY) / scale;
  return {
    x: Math.min(Math.max(Math.round(left), 0), most.width - width),
    y: Math.min(Math.max(Math.round(top), 0), most.height - height),
    width,
    height,
  };
}

/** The view that shows `crop` in the frame: the inverse of `cropRect`, kept inside its limits. */
export function viewFromCrop(crop: CropRectPx, image: CropImage, frame: CropFrame): CropView {
  const cover = coverScale(image, frame);
  if (!(cover > 0) || !(crop.width > 0) || !(crop.height > 0)) {
    return clampView({ zoom: 1, offsetX: 0, offsetY: 0 }, image, frame);
  }
  // A crop of another shape than the frame is shown whole across its tighter side.
  const zoom = Math.max(frame.width / (crop.width * cover), frame.height / (crop.height * cover));
  const scale = cover * zoom;
  return clampView(
    {
      zoom,
      offsetX: (image.width / 2 - (crop.x + crop.width / 2)) * scale,
      offsetY: (image.height / 2 - (crop.y + crop.height / 2)) * scale,
    },
    image,
    frame,
  );
}

/** The view after one key press: an arrow moves the photo, plus and minus zoom it. */
export function keyStep(
  view: CropView,
  key: CropKey,
  image: CropImage,
  frame: CropFrame,
): CropView {
  const held = clampView(view, image, frame);
  const step = image.width * coverScale(image, frame) * held.zoom * CROP_KEY_MOVE_SHARE;
  switch (key) {
    case 'ArrowLeft':
      return moveView(held, -step, 0, image, frame);
    case 'ArrowRight':
      return moveView(held, step, 0, image, frame);
    case 'ArrowUp':
      return moveView(held, 0, -step, image, frame);
    case 'ArrowDown':
      return moveView(held, 0, step, image, frame);
    case '+':
    case '=':
      return zoomView(held, held.zoom * CROP_KEY_ZOOM_STEP, image, frame);
    case '-':
      return zoomView(held, held.zoom / CROP_KEY_ZOOM_STEP, image, frame);
    default:
      return assertNever(key);
  }
}
