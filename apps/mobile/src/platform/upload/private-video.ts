import { plainVideo } from './plain-video';

// PM-upload on the web: what a video of a private chat needs before it is encrypted, as no server sees it.

/** The same video, telling nothing but its picture and its sound; null where that cannot be made sure. */
export async function plainCopy(file: Blob): Promise<Blob | null> {
  const patches = await plainVideo({
    size: file.size,
    read: async (at, length) => new Uint8Array(await file.slice(at, at + length).arrayBuffer()),
  });
  if (patches === null) return null;
  const parts: BlobPart[] = [];
  let at = 0;
  for (const patch of patches) {
    parts.push(file.slice(at, patch.at), patch.bytes);
    at = patch.at + patch.bytes.length;
  }
  parts.push(file.slice(at));
  return new Blob(parts, { type: file.type });
}

/** A picture of the beginning is often black: the first frame is taken a little later. */
const FRAME_AT_SECONDS = 0.1;

/** A frame of a video, at most `maxWidth` wide, on a canvas the caller frees; null where none can be drawn. */
export function drawFrame(
  file: Blob,
  maxWidth: number,
  timeoutMs: number,
): Promise<HTMLCanvasElement | null> {
  return new Promise((resolve) => {
    const element = document.createElement('video');
    const url = URL.createObjectURL(file);
    const finish = (canvas: HTMLCanvasElement | null): void => {
      clearTimeout(timer);
      element.onloadeddata = null;
      element.onseeked = null;
      element.onerror = null;
      element.removeAttribute('src');
      element.load();
      URL.revokeObjectURL(url);
      resolve(canvas);
    };
    const timer = setTimeout(() => {
      finish(null);
    }, timeoutMs);
    element.onloadeddata = () => {
      const { duration } = element;
      element.currentTime = Number.isFinite(duration)
        ? Math.min(FRAME_AT_SECONDS, duration / 2)
        : FRAME_AT_SECONDS;
    };
    element.onseeked = () => {
      const { videoWidth, videoHeight } = element;
      const width = Math.min(maxWidth, videoWidth);
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = Math.round((videoHeight * width) / videoWidth);
      const ctx = videoWidth > 0 && videoHeight > 0 ? canvas.getContext('2d') : null;
      ctx?.drawImage(element, 0, 0, canvas.width, canvas.height);
      finish(ctx === null ? null : canvas);
    };
    element.onerror = () => {
      finish(null);
    };
    element.preload = 'auto';
    element.muted = true;
    element.playsInline = true;
    element.src = url;
  });
}
