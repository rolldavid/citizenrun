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

/** Pixel size of an image file through createImageBitmap; rejects when the browser cannot decode it. */
export async function measureImage(file: Blob): Promise<{ width: number; height: number }> {
  const bitmap = await createImageBitmap(file);
  const size = { width: bitmap.width, height: bitmap.height };
  bitmap.close();
  return size;
}
