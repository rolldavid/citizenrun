import { useEffect, useRef, useState } from 'react';

import { VIDEO_METADATA_TIMEOUT_MS } from './constants';
import { classifyPicked } from './selection';
import type { FileDropOptions, PickOutcome, PickedFile, PickedMedia } from './types';
import { measureImage, readVideoMetadata } from './web-media';

// PM-upload-post-media's drop, on the web: files dropped anywhere on the page, or pasted into it.

/** A document as the device names it; `remember` keeps its bytes under the address it gets. */
export function fileOf(
  file: File,
  previewUri: string,
  remember: (uri: string, file: File) => void,
): PickedFile {
  remember(previewUri, file);
  return {
    kind: 'file',
    previewUri,
    name: file.name,
    mimeType: file.type === '' ? null : file.type,
    fileSize: file.size,
  };
}

function isPicture({ type }: File): boolean {
  return type.startsWith('image/') || type.startsWith('video/');
}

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
  opts: FileDropOptions,
  remember: (uri: string, file: File) => void,
): { dragging: boolean } {
  const { enabled, onDrop, onFile, pastes = false, guards = false } = opts;
  const [dragging, setDragging] = useState(false);
  // A new callback does not subscribe again.
  const latest = useRef({ onDrop, onFile, remember });
  useEffect(() => {
    latest.current = { onDrop, onFile, remember };
  }, [onDrop, onFile, remember]);

  useEffect(() => {
    if (!enabled && !guards) return undefined;
    let active = true;

    // A file is kept from the browser, which would leave the page to show it.
    const keep = (event: DragEvent): boolean => {
      const files = carriesFiles(event);
      if (enabled || files) event.preventDefault();
      return files;
    };
    const take = (files: FileList | undefined): void => {
      const first = files?.[0];
      if (!enabled || files === undefined || first === undefined) return;
      const { onFile: takeFile, remember: keepBytes } = latest.current;
      if (takeFile !== undefined && !isPicture(first)) {
        takeFile(fileOf(first, URL.createObjectURL(first), keepBytes));
        return;
      }
      void classifyDrop(Array.from(files), latest.current.remember).then(({ outcome, made }) => {
        if (active) {
          latest.current.onDrop(outcome);
        } else {
          // nobody listens any more: nothing will release what the drop made
          revokeAll(made);
        }
      });
    };
    const over = (event: DragEvent): void => {
      if (!keep(event)) return;
      if (enabled) setDragging(true);
      else if (event.dataTransfer !== null) event.dataTransfer.dropEffect = 'none';
    };
    const leave = (event: DragEvent): void => {
      // only when the pointer leaves the window
      if (event.relatedTarget === null) setDragging(false);
    };
    const drop = (event: DragEvent): void => {
      keep(event);
      setDragging(false);
      take(event.dataTransfer?.files);
    };
    const paste = (event: ClipboardEvent): void => {
      const board = event.clipboardData;
      // Words copied from a document often come with a picture of themselves: the words are meant.
      if (!board?.files.length || board.getData('text/plain') !== '') return;
      event.preventDefault();
      take(board.files);
    };

    const heard = Object.entries({
      dragenter: over,
      dragover: over,
      dragleave: leave,
      drop,
      ...(enabled && pastes ? { paste } : {}),
    }) as [string, EventListener][]; // each name has the event its listener takes
    for (const [name, listener] of heard) window.addEventListener(name, listener);
    return () => {
      active = false;
      for (const [name, listener] of heard) window.removeEventListener(name, listener);
      setDragging(false);
    };
  }, [enabled, guards, pastes]);

  return { dragging };
}
