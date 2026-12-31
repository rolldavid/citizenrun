import type { TFunction } from '@citizenrun/shared';
import { FILE_CONTENT_TYPES, FILE_EXTENSIONS } from '@citizenrun/shared/rooms';
import type { FileContentType } from '@citizenrun/shared/rooms';

import type { FileProblem } from '@/lib/private-files';

import type {
  AttachmentAccess,
  AttachmentNotice,
  AttachmentProblem,
  ChatAttachment,
  ChatAttachmentKind,
} from '../view-models/thread.types';

import { pressClip } from './clips';
import { fileSizeText } from './file-size';
import { errorSentence } from './inbox-t';

const BETWEEN = ' · ';
const SECOND_MS = 1_000;
const MINUTE = 60;

/** What a photo, a video or a file is called where it has no name of its own. */
export function kindWord(kind: ChatAttachmentKind, t: TFunction): string {
  switch (kind) {
    case 'photo':
      return t('messages:attachment.photo');
    case 'video':
      return t('messages:attachment.video');
    case 'file':
      return t('messages:attachment.file');
  }
}

/** What a file is, in the word people have for it. */
export function fileWord(contentType: string, t: TFunction): string {
  const known: FileContentType | undefined = FILE_CONTENT_TYPES.find(
    (type) => type === contentType,
  );
  switch (known === undefined ? undefined : FILE_EXTENSIONS[known]) {
    case 'pdf':
      return t('messages:attachment.pdf');
    case 'txt':
      return t('messages:attachment.text');
    case 'csv':
      return t('messages:attachment.csv');
    case 'docx':
      return t('messages:attachment.word');
    case 'xlsx':
      return t('messages:attachment.excel');
    case 'pptx':
      return t('messages:attachment.powerpoint');
    case undefined:
      return t('messages:attachment.file');
  }
}

type Named = Pick<ChatAttachment, 'kind' | 'name' | 'contentType' | 'sizeBytes' | 'durationMs'>;

export function fileName({ name }: Pick<Named, 'name'>, t: TFunction): string {
  return name ?? t('messages:attachment.file');
}

/** "PDF · 1.2 MB", under a file's name. */
export function fileDetail(file: Named, locale: string, t: TFunction): string {
  return [fileWord(file.contentType, t), fileSizeText(file.sizeBytes, locale, t)].join(BETWEEN);
}

/** "0:32", as a video shows its length; null where nobody knows it. */
export function clipLength(durationMs: number | null): string | null {
  if (durationMs === null) return null;
  const seconds = Math.max(1, Math.round(durationMs / SECOND_MS));
  return `${String(Math.floor(seconds / MINUTE))}:${String(seconds % MINUTE).padStart(2, '0')}`;
}

/** The name of a photo or a video: "Photo from Robin Vale", "Video, 0:32, from Robin Vale". */
export function pictureName(
  { kind, durationMs }: Pick<Named, 'kind' | 'durationMs'>,
  /** Who sent it; null for one's own. */
  from: string | null,
  t: TFunction,
): string {
  if (kind !== 'video') {
    return from === null ? t('messages:photo.altYours') : t('messages:photo.alt', { name: from });
  }
  const length = clipLength(durationMs);
  if (from === null) {
    return length === null
      ? t('messages:video.altShortYours')
      : t('messages:video.altYours', { length });
  }
  return length === null
    ? t('messages:video.altShort', { name: from })
    : t('messages:video.alt', { length, name: from });
}

/** What a screen reader says of a file: its name, what it is, and how large. */
export function fileSaid(file: Named, locale: string, t: TFunction): string {
  return [
    fileName(file, t),
    fileWord(file.contentType, t),
    fileSizeText(file.sizeBytes, locale, t),
  ].join(', ');
}

function tooLarge(kind: ChatAttachmentKind, t: TFunction): string {
  switch (kind) {
    case 'photo':
      return t('messages:attachment.photoTooLarge');
    case 'video':
      return t('messages:attachment.videoTooLarge');
    case 'file':
      return t('messages:attachment.fileTooLarge');
  }
}

/** Why something in the bar cannot be sent, or did not go up, in one sentence. */
export function problemText(
  kind: ChatAttachmentKind,
  problem: AttachmentProblem | null,
  t: TFunction,
): string {
  if (problem === null) return t('messages:attachment.failed');
  if (problem === 'tooLarge' || problem === 'upload_too_large') return tooLarge(kind, t);
  if (problem === 'tooLong') return t('messages:attachment.tooLong');
  if (problem === 'fileType') return t('messages:attachment.fileType');
  if (problem === 'notPlain') return t('messages:attachment.asFile');
  // The server's own sentence for the second one speaks of a photo.
  if (problem === 'unreadable' || problem === 'upload_invalid') {
    return t('messages:attachment.unreadable');
  }
  return errorSentence(problem, t);
}

/** Why the file of a private message did not leave, under that message. */
export function fileProblemText(
  problem: FileProblem,
  kind: ChatAttachmentKind,
  t: TFunction,
): string {
  const notSent = t('messages:bubble.failed');
  switch (problem) {
    case 'too_large':
      return `${notSent} ${tooLarge(kind, t)}`;
    case 'daily_limit':
      return `${notSent} ${errorSentence('daily_limit_reached', t)}`;
    case 'paused':
      return `${notSent} ${errorSentence('uploads_paused', t)}`;
    case 'not_here':
      return t('messages:attachment.again');
    case 'refused':
      return notSent;
  }
}

/** What is said beside the bar, because nothing stands in it. */
export function noticeText(notice: AttachmentNotice, t: TFunction): string {
  switch (notice) {
    case 'onlyOne':
      return t('messages:attachment.onlyOne');
    case 'unreadable':
      return t('messages:attachment.unreadable');
    case 'photosBlocked':
      return t('common:device.photos.blocked');
    case 'notHere':
      return t('errors:attachment_not_allowed');
  }
}

/** Why one's own message reached nobody. */
export function blockedText(kind: ChatAttachmentKind, t: TFunction): string {
  switch (kind) {
    case 'photo':
      return t('messages:attachment.photoBlocked');
    case 'video':
      return t('messages:attachment.videoBlocked');
    case 'file':
      return t('messages:attachment.fileBlocked');
  }
}

/** A video and a file in a bubble, as a screen reader's actions of the message. */
export function attachmentActions(
  messageKey: string,
  attachment: ChatAttachment | null,
  isSent: boolean,
  { t, onSaveFile }: { t: TFunction; onSaveFile: AttachmentAccess['onSaveFile'] },
): { name: string; label: string; run: () => void }[] {
  if (attachment?.kind === 'video') {
    return [
      {
        name: 'play',
        label: t('common:ui.video.play'),
        run: () => {
          pressClip(messageKey);
        },
      },
    ];
  }
  if (attachment?.kind !== 'file' || !isSent) return [];
  return [
    {
      name: 'save',
      label: t('messages:attachment.save', { name: fileName(attachment, t) }),
      run: () => {
        void onSaveFile(attachment);
      },
    },
  ];
}
