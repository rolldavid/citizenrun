import type { ErrorCode } from '@citizenrun/shared';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { upload } from '@/platform/upload';
import type { PickFileOutcome, PickOutcome } from '@/platform/upload';

import type {
  AttachmentNotice,
  AttachmentWay,
  ChosenAttachment,
  AttachmentUpload,
} from '../data/attachment-upload';
import type { AttachmentLinkInput, ChatAttachmentKind } from '../data/chat-types';
import { linkOf, saveAttachment, useAttachmentLinks } from '../data/use-attachment-links';
import { useChatAttachment } from '../data/use-chat-attachment';

import { picturesOf, samePictures } from './room.build';
import type { AttachmentAccess } from './thread.types';

export type FilesNotice =
  | { kind: 'attachment'; notice: AttachmentNotice }
  | { kind: 'notSaved' }
  | { kind: 'error'; code: ErrorCode };

const NO_PICTURES: readonly AttachmentLinkInput[] = [];

function kindOf(outcome: PickOutcome | PickFileOutcome): ChatAttachmentKind | null {
  if (outcome.kind !== 'picked') return null;
  return 'item' in outcome ? 'file' : (outcome.items[0]?.kind ?? null);
}

type SeenEntries = readonly { key: string; picture: AttachmentLinkInput | null }[];

/** The photos, stills and files of the messages of one chat: their addresses, and saving one. */
export function useChatPictures(onNotice: (notice: FilesNotice) => void): {
  /** The messages on screen, whose pictures are needed. */
  onSeen: (entries: SeenEntries, visible: ReadonlySet<string>) => void;
  access: AttachmentAccess;
} {
  const [pictures, setPictures] = useState(NO_PICTURES);
  const { urls, onBroken } = useAttachmentLinks(pictures);
  const onSeen = useCallback((entries: SeenEntries, visible: ReadonlySet<string>) => {
    setPictures((held) => samePictures(held, picturesOf(entries, visible)));
  }, []);
  const access = useMemo<AttachmentAccess>(
    () => ({
      links: urls,
      onBrokenLink: onBroken,
      onAskVideo: (id) => linkOf(id).catch(() => null),
      onSaveFile: async (file) => {
        if (!(await saveAttachment(file))) onNotice({ kind: 'notSaved' });
      },
    }),
    [urls, onBroken, onNotice],
  );
  return { onSeen, access };
}

/**
 * The photos, videos and files of one open chat: the one in its bar, from the picker, a drop or a
 * paste, and those of its messages.
 */
export function useChatFiles(input: {
  way: AttachmentWay;
  /** What may be sent here now. */
  kinds: readonly ChatAttachmentKind[];
  /** The chat is the page in front: it alone hears of files dropped on the window. */
  inFront: boolean;
  /** Something was chosen: it takes the place of what the app itself has put into the bar. */
  onChoose: () => void;
  onNotice: (notice: FilesNotice) => void;
}): {
  chosen: ChosenAttachment | null;
  dragging: boolean;
  onAttach: (kind: ChatAttachmentKind) => void;
  onRetry: () => void;
  /** Stops what is on its way, or takes it off. */
  onTakeOff: () => void;
  handOff: AttachmentUpload['handOff'];
  handOver: AttachmentUpload['handOver'];
  giveBack: AttachmentUpload['giveBack'];
  /** The messages on screen, whose pictures are needed. */
  onSeen: (entries: SeenEntries, visible: ReadonlySet<string>) => void;
  access: AttachmentAccess;
} {
  const { way, kinds, inFront, onChoose, onNotice } = input;
  const latest = useRef({ kinds, onChoose });
  useEffect(() => {
    latest.current = { kinds, onChoose };
  });
  const { chosen, attachment } = useChatAttachment(
    way,
    useCallback(
      (notice: AttachmentNotice) => {
        onNotice({ kind: 'attachment', notice });
      },
      [onNotice],
    ),
  );

  const onAttach = useCallback(
    (kind: ChatAttachmentKind) => {
      const now = latest.current;
      if (!now.kinds.includes(kind)) return;
      now.onChoose();
      // At once, inside the press: a browser opens its picker only then.
      attachment.pick(kind);
    },
    [attachment],
  );
  const take = useCallback(
    (outcome: PickOutcome | PickFileOutcome) => {
      const now = latest.current;
      const kind = kindOf(outcome);
      if (kind !== null && !now.kinds.includes(kind)) {
        if (outcome.kind === 'picked') {
          upload.release('item' in outcome ? [outcome.item] : outcome.items);
        }
        onNotice({ kind: 'error', code: 'attachment_not_allowed' });
        return;
      }
      if (kind !== null) now.onChoose();
      attachment.take(outcome);
    },
    [attachment, onNotice],
  );
  const { dragging } = upload.useFileDrop({
    enabled: inFront && kinds.length > 0,
    onDrop: take,
    onFile: useCallback(
      (item) => {
        take({ kind: 'picked', item });
      },
      [take],
    ),
    pastes: true,
    guards: inFront,
  });

  const { onSeen, access } = useChatPictures(onNotice);
  return {
    chosen,
    dragging,
    onAttach,
    onRetry: attachment.retry,
    onTakeOff: attachment.takeOff,
    handOff: attachment.handOff,
    handOver: attachment.handOver,
    giveBack: attachment.giveBack,
    onSeen,
    access,
  };
}
