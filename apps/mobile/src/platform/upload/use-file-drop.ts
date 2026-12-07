import { useEffect, useRef, useState } from 'react';

import { VIDEO_METADATA_TIMEOUT_MS } from './constants';
import { classifyPicked } from './selection';
import type { PickOutcome, PickedMedia } from './types';
import { measureImage, readVideoMetadata } from './web-media';

// PM-upload-post-media's drop, on the web: files dropped anywhere on the page.

/** One dropped file as PickedMedia; rejects when a photo cannot be decoded. */
async function toPicked(file: File, previewUri: string): Promise<PickedMedia> {
  const mimeType = file.type === '' ? null : file.type;
  if (file.type.startsWith('video/')) {
    const meta = await readVideoMetadata(file, VIDEO_METADATA_TIMEOUT_MS);
    return {
      kind: 'video',
      previewUri,
      width: meta?.width ?? 0,
      height: meta?.height ?? 0,
      durationMs: meta?.durationMs ?? null,
      mimeType,
      fileSize: file.size,
    };
  }
  const { width, height } = await measureImage(file);
  return { kind: 'photo', previewUri, width, height, mimeType, fileSize: file.size };
}

function revokeAll(uris: readonly string[]): void {
  for (const uri of uris) {
    URL.revokeObjectURL(uri);
  }
}

/**
 * Classifies a drop's files in order; a photo that cannot be decoded fails the whole drop and revokes
 * every URL the drop made. `made` lists the URLs still held.
 */
async function classifyDrop(
  files: readonly File[],
  remember: (uri: string, file: File) => void,
): Promise<{ outcome: PickOutcome; made: readonly string[] }> {
  const made: string[] = [];
  const pending: Promise<PickedMedia>[] = [];
  for (const file of files) {
    const previewUri = URL.createObjectURL(file);
    made.push(previewUri);
    remember(previewUri, file);
    pending.push(toPicked(file, previewUri));
  }
  try {
    return { outcome: classifyPicked(await Promise.all(pending)), made };
  } catch {
    revokeAll(made);
    return { outcome: { kind: 'failed', code: 'upload.decode_failed' }, made: [] };
  }
}

function carriesFiles(event: DragEvent): boolean {
  const types = event.dataTransfer?.types;
  return types !== undefined && Array.from(types).includes('Files');
}

export function useWindowFileDrop(
  opts: { enabled: boolean; onDrop: (outcome: PickOutcome) => void },
  remember: (uri: string, file: File) => void,
): { dragging: boolean } {
  const { enabled, onDrop } = opts;
  const [dragging, setDragging] = useState(false);
  // A new callback does not subscribe again.
  const latest = useRef({ onDrop, remember });
  useEffect(() => {
    latest.current = { onDrop, remember };
  }, [onDrop, remember]);

  useEffect(() => {
    if (!enabled) {
      return undefined;
    }
    let active = true;

    function over(event: DragEvent): void {
      event.preventDefault();
      if (carriesFiles(event)) {
        setDragging(true);
      }
    }

    function leave(event: DragEvent): void {
      // only when the pointer leaves the window
      if (event.relatedTarget === null) {
        setDragging(false);
      }
    }

    function drop(event: DragEvent): void {
      event.preventDefault();
      setDragging(false);
      const files = Array.from(event.dataTransfer?.files ?? []);
      if (files.length === 0) {
        return;
      }
      void classifyDrop(files, latest.current.remember).then(({ outcome, made }) => {
        if (active) {
          latest.current.onDrop(outcome);
        } else {
          // nobody listens any more: nothing will release what the drop made
          revokeAll(made);
        }
      });
    }

    window.addEventListener('dragenter', over);
    window.addEventListener('dragover', over);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      active = false;
      window.removeEventListener('dragenter', over);
      window.removeEventListener('dragover', over);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
      setDragging(false);
    };
  }, [enabled]);

  return { dragging };
}
