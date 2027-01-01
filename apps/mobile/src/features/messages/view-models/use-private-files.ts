import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import { asksBeforeSaving, fileOfLine, shownFileName } from '@/lib/private-files';
import type { FileClient, FileView } from '@/lib/private-files';
import { isSomebodyElse } from '@/lib/protected-chats';
import type { ChatOnScreen, LineView } from '@/lib/protected-chats';
import { onSessionEnd } from '@/lib/session-generation';
import { share } from '@/platform/share';

import { localFileOf } from '../data/local-files';
import { createPrivateFileOpener } from '../data/private-file-opener';
import type { SeenPicture } from '../data/private-file-opener';
import { drawSentFiles } from '../data/private-sent-files';

import type { SealedFiles } from './sealed-thread.build';
import type { AttachmentAccess, ChatAttachment } from './thread.types';
import type { FilesNotice } from './use-chat-files';

type Saving = { name: string; onConfirm: () => void; onClose: () => void };
/**
 * The photos, videos and files of a private chat: opened on this device as they come into view or are
 * pressed, and freed when the chat is left. What stood in the chat before it was private goes on as it was.
 */
export function usePrivateFiles({
  client,
  chat,
  lines,
  sentHere,
  old,
  onNotice,
  onSomebodyElse,
}: {
  /** Null while photos and files are not part of private chats here. */
  client: FileClient<ChatOnScreen> | null;
  chat: ChatOnScreen | null;
  lines: readonly LineView[];
  /** What was sent on this visit. */
  sentHere: ReadonlySet<string>;
  /** Those of the ordinary messages above. */
  old: AttachmentAccess;
  onNotice: (notice: FilesNotice) => void;
  onSomebodyElse: () => void;
}): {
  drawn: SealedFiles | null;
  access: AttachmentAccess;
  /** A file that can run on this device is about to be saved. */
  saving: Saving | null;
  onVisible: (messages: readonly string[]) => void;
} {
  const [opener] = useState(createPrivateFileOpener);
  useEffect(() => {
    opener.serve(async (input) => {
      if (client === null || chat === null) return { state: 'cancelled' };
      try {
        return await client.openFile({ ...input, chat });
      } catch (error) {
        if (!isSomebodyElse(error)) throw error;
        onSomebodyElse();
        return { state: 'cancelled' };
      }
    });
  }, [chat, client, onSomebodyElse, opener]);
  useEffect(() => {
    const end = opener.begin();
    const stopHearing = onSessionEnd(end);
    return () => {
      stopHearing();
      end();
    };
  }, [opener]);
  const { openings, links } = useSyncExternalStore(opener.subscribe, opener.get, opener.get);

  const isOn = client !== null;
  const files = useMemo<ReadonlyMap<string, FileView>>(
    () =>
      new Map(
        lines.flatMap((line) => {
          const file = isOn && line.type === 'text' ? fileOfLine(line) : null;
          return file === null || line.type !== 'text' ? [] : [[line.message, file] as const];
        }),
      ),
    [isOn, lines],
  );
  // From the press on, also before their line is there.
  const own = useMemo(
    () => [
      ...sentHere,
      ...lines.flatMap((line) =>
        line.type === 'text' && line.isOwn && !sentHere.has(line.message) ? [line.message] : [],
      ),
    ],
    [lines, sentHere],
  );
  useEffect(() => drawSentFiles(own), [own]);

  const visible = useRef<readonly string[]>([]);
  const showPictures = useCallback(() => {
    opener.show(
      visible.current.flatMap((message): SeenPicture[] => {
        const file = files.get(message);
        // Drawn from the copy that was chosen, while that is held.
        if (file === undefined || localFileOf(message) !== null) return [];
        // One on its way can be opened from what is encrypted here already, and not before.
        if (file.way?.step === 'sealing' || file.way?.step === 'failed') return [];
        if (file.kind === 'photo') return [{ message, part: 'whole' }];
        return file.kind === 'video' && file.hasSmall ? [{ message, part: 'small' }] : [];
      }),
    );
  }, [files, opener]);
  useEffect(() => {
    showPictures();
  }, [showPictures]);
  const onVisible = useCallback(
    (messages: readonly string[]) => {
      visible.current = messages;
      showPictures();
    },
    [showPictures],
  );

  const [asking, setAsking] = useState<ChatAttachment | null>(null);
  const save = useCallback(
    async (message: string): Promise<void> => {
      const file = files.get(message);
      if (file === undefined) return;
      const opened = await opener.take(message);
      // Its message says why not.
      if (opened === null) return;
      const name = file.name === null ? '' : shownFileName(file.name);
      const outcome = await share.saveOpened({
        ...opened,
        fileName: name === '' ? 'file' : name,
        mimeType: file.contentType,
      });
      if (outcome === 'failed') onNotice({ kind: 'notSaved' });
    },
    [files, onNotice, opener],
  );
  const saving = useMemo<Saving | null>(() => {
    if (asking === null) return null;
    const onClose = (): void => {
      setAsking(null);
    };
    return {
      name: asking.name ?? '',
      onClose,
      onConfirm: () => {
        onClose();
        void save(asking.id);
      },
    };
  }, [asking, save]);

  const access = useMemo<AttachmentAccess>(
    () => ({
      links: { ...old.links, ...links },
      isPrivate: (id) => files.has(id),
      onBrokenLink: (link) => {
        const { attachmentId: message, variant } = link;
        if (!files.has(message)) old.onBrokenLink(link);
        else opener.broken({ message, part: variant === 'full' ? 'whole' : 'small' });
      },
      onAskVideo: (id) => (files.has(id) ? opener.play(id) : old.onAskVideo(id)),
      onSaveFile: async (file) => {
        if (!files.has(file.id)) await old.onSaveFile(file);
        else if (asksBeforeSaving(files.get(file.id)?.name ?? '')) setAsking(file);
        else await save(file.id);
      },
    }),
    [files, links, old, opener, save],
  );
  const drawn = useMemo<SealedFiles | null>(
    () =>
      isOn
        ? {
            of: (message) => {
              const file = files.get(message);
              return file === undefined
                ? null
                : { file, opening: openings[message] ?? null, local: localFileOf(message) };
            },
            bind: {
              open: (message) => {
                const kind = files.get(message)?.kind;
                // Whoever asked for a file has answered already whether it may be saved.
                if (kind === 'file') void save(message);
                else if (kind === 'video') void opener.play(message);
                else opener.again({ message, part: 'whole' });
              },
              stop: opener.stop,
            },
          }
        : null,
    [files, isOn, openings, opener, save],
  );
  return { drawn, access, saving, onVisible };
}
