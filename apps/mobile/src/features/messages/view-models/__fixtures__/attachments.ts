import type { AttachmentAccess, ChatAttachment, ChosenAttachment } from '../thread.types';

/** What an open chat hands its photos, videos and files; nothing leaves the page. */
export function fixtureAccess(more: Partial<AttachmentAccess> = {}): AttachmentAccess {
  return {
    links: {},
    onBrokenLink: () => undefined,
    onAskVideo: () => Promise.resolve(null),
    onSaveFile: () => Promise.resolve(),
    ...more,
  };
}

function fixtureId(n: number): string {
  return `01890000-0000-7000-8000-${String(7600 + n).padStart(12, '0')}`;
}

/** A photo in the bar, as large as a phone's photo is once it is made ready. */
export function fixtureChosen(more: Partial<ChosenAttachment> = {}): ChosenAttachment {
  return {
    kind: 'photo',
    previewUri: null,
    name: null,
    contentType: null,
    size: 412_000,
    durationMs: null,
    status: 'ready',
    progress: null,
    problem: null,
    ...more,
  };
}
export const CHOSEN_FILE = fixtureChosen({
  kind: 'file',
  name: 'Meeting agenda.pdf',
  contentType: 'application/pdf',
  size: 1_300_000,
});
export const CHOSEN_VIDEO = fixtureChosen({ kind: 'video', size: 8_400_000, durationMs: 32_000 });

export const AGENDA: ChatAttachment = {
  id: fixtureId(60),
  kind: 'file',
  state: 'ready',
  name: 'Meeting agenda.pdf',
  contentType: 'application/pdf',
  sizeBytes: 184_000,
  width: null,
  height: null,
  durationMs: null,
  blurhash: null,
};
export const HALL: ChatAttachment = {
  ...AGENDA,
  id: fixtureId(61),
  kind: 'photo',
  name: null,
  contentType: 'image/webp',
  sizeBytes: 420_000,
  width: 1200,
  height: 900,
};
export const WALK: ChatAttachment = {
  ...AGENDA,
  id: fixtureId(62),
  kind: 'video',
  name: null,
  contentType: 'video/mp4',
  sizeBytes: 8_400_000,
  width: 720,
  height: 1280,
  durationMs: 32_000,
};
