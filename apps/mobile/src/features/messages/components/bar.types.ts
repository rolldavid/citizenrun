/** What a thread lets a person send besides words, in the order the menu offers it. */
export type AttachKind = 'file' | 'photo' | 'video';

/** What a person chose to send, as the bar shows it before it is sent. */
export type BarAttachment = {
  kind: AttachKind;
  /** The photo as the device holds it; null for a video or a file, which show their sign. */
  previewUri: string | null;
  /** A file's own name; null for a photo and a video, whose kind says enough. */
  name: string | null;
  /** In bytes; null until it is known. */
  size: number | null;
  status: 'uploading' | 'ready' | 'failed';
  /** How much of it has gone up, from 0 to 1; null until that is known. */
  progress: number | null;
};
