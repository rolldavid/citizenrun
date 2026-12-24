import type { CropRect } from './types';

// PM-upload on the web: a photo is cropped, resized and encoded on a canvas of the app's own (D-1104).

/** How long an encode waits for `toBlob`: the browser may put it off until the page is idle. */
export const ENCODE_WAIT_MS = 400;

const JPEG = 'image/jpeg';

/** The pictures drawn by the app itself and not encoded yet, by the URI they are handed on under. */
const offered = new Map<string, HTMLCanvasElement>();
let offers = 0;

/** Frees a canvas's memory at once: Safari keeps few of this size. */
export function freeCanvas(canvas: HTMLCanvasElement): void {
  canvas.width = 0;
  canvas.height = 0;
}

/** Hands on a finished drawing as it is, for `drawPhoto` to read: it is then encoded once, as a JPEG. */
export function offerCanvas(canvas: HTMLCanvasElement): string {
  offers += 1;
  const uri = `canvas:${String(offers)}`;
  offered.set(uri, canvas);
  return uri;
}

/** Frees a drawing that was handed on. Safe to call twice. */
export function withdrawCanvas(uri: string): void {
  const canvas = offered.get(uri);
  if (canvas === undefined) return;
  offered.delete(uri);
  freeCanvas(canvas);
}

type Source = { image: CanvasImageSource; width: number; height: number };

/** The picture of a URI at its own size, turned as its EXIF orientation says; null when it cannot be decoded. */
async function sourceOf(uri: string): Promise<Source | null> {
  const drawn = offered.get(uri);
  if (drawn !== undefined) return { image: drawn, width: drawn.width, height: drawn.height };
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => {
      resolve({ image, width: image.naturalWidth, height: image.naturalHeight });
    };
    image.onerror = () => {
      resolve(null);
    };
    image.src = uri;
  });
}

/**
 * The part of a photo that is posted, at most `maxWidth` wide and never enlarged, on a canvas the
 * caller frees; null when the browser cannot decode the photo.
 */
export async function drawPhoto(
  uri: string,
  crop: CropRect | null,
  maxWidth: number,
): Promise<HTMLCanvasElement | null> {
  const source = await sourceOf(uri);
  if (source === null) return null;
  const part = crop ?? { originX: 0, originY: 0, width: source.width, height: source.height };
  if (part.width <= 0 || part.height <= 0) return null;
  const width = Math.max(1, Math.round(Math.min(maxWidth, part.width)));
  const height = Math.max(1, Math.round((part.height * width) / part.width));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx === null) throw new Error('the browser gave no canvas to draw a photo on');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(
    source.image,
    part.originX,
    part.originY,
    part.width,
    part.height,
    0,
    0,
    width,
    height,
  );
  return canvas;
}

/** The bytes of a data URL; null when the browser answered another type, as it does for one it cannot encode. */
function blobOf(dataUrl: string): Blob | null {
  const start = `data:${JPEG};base64,`;
  if (!dataUrl.startsWith(start)) return null;
  const text = atob(dataUrl.slice(start.length));
  const bytes = new Uint8Array(text.length);
  for (let at = 0; at < text.length; at += 1) bytes[at] = text.charCodeAt(at);
  return new Blob([bytes], { type: JPEG });
}

/**
 * The canvas as a JPEG; null when the browser cannot encode it, or when `signal` aborts first.
 * `toBlob` keeps the page moving, so it is asked first. When it has not answered in time the canvas
 * is encoded at once, and what `toBlob` answers later is dropped.
 */
export function encodeJpeg(
  canvas: HTMLCanvasElement,
  quality: number,
  signal?: AbortSignal,
): Promise<Blob | null> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted === true) {
      resolve(null);
      return;
    }
    const stop = (): void => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };
    const onAbort = (): void => {
      stop();
      resolve(null);
    };
    const timer = setTimeout(() => {
      stop();
      try {
        resolve(blobOf(canvas.toDataURL(JPEG, quality)));
      } catch (error: unknown) {
        reject(error instanceof Error ? error : new Error('the canvas cannot be read'));
      }
    }, ENCODE_WAIT_MS);
    signal?.addEventListener('abort', onAbort);
    try {
      canvas.toBlob(
        (blob) => {
          stop();
          resolve(blob?.type === JPEG ? blob : null);
        },
        JPEG,
        quality,
      );
    } catch (error: unknown) {
      stop();
      reject(error instanceof Error ? error : new Error('the canvas cannot be read'));
    }
  });
}
