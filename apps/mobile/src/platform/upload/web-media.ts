// PM-upload-post-media on the web: reading a picked or dropped file's size and length in the browser.

/** Width, height and duration of a video file read from a detached <video preload="metadata">, or null after timeoutMs or an error. */
export function readVideoMetadata(
  file: Blob,
  timeoutMs: number,
): Promise<{ width: number; height: number; durationMs: number | null } | null> {
  return new Promise((resolve) => {
    const element = document.createElement('video');
    const url = URL.createObjectURL(file);
    let done = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    function finish(
      result: { width: number; height: number; durationMs: number | null } | null,
    ): void {
      if (done) {
        return;
      }
      done = true;
      if (timer !== null) {
        clearTimeout(timer);
      }
      element.removeEventListener('loadedmetadata', onMetadata);
      element.removeEventListener('error', onError);
      element.removeAttribute('src');
      URL.revokeObjectURL(url);
      resolve(result);
    }

    function onMetadata(): void {
      const { duration } = element;
      finish({
        width: element.videoWidth,
        height: element.videoHeight,
        durationMs: Number.isFinite(duration) ? Math.round(duration * 1000) : null,
      });
    }

    function onError(): void {
      finish(null);
    }

    element.preload = 'metadata';
    element.muted = true;
    element.addEventListener('loadedmetadata', onMetadata);
    element.addEventListener('error', onError);
    timer = setTimeout(() => {
      finish(null);
    }, timeoutMs);
    element.src = url;
  });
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

/** Pixel size of an image file through createImageBitmap; rejects when the browser cannot decode it. */
export async function measureImage(file: Blob): Promise<{ width: number; height: number }> {
  const bitmap = await createImageBitmap(file);
  const size = { width: bitmap.width, height: bitmap.height };
  bitmap.close();
  return size;
}
