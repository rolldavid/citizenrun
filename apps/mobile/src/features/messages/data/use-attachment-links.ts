import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { holdSession } from '@/lib/session-generation';
import { share } from '@/platform/share';

import type { AttachmentLink, AttachmentLinkInput, ChatAttachment } from './chat-types';
import { roomRequests } from './room-requests';

/** One request asks for this many at most. */
const LINKS_MOST = 20;
/** A link is asked for anew this long before it ends. */
const BEFORE_END_MS = 10_000;

function keyOf({ attachmentId, variant }: AttachmentLinkInput): string {
  return `${attachmentId}:${variant}`;
}

/** After a request that failed, or a picture that could not be loaded. */
const AGAIN_MS = 5_000;
const AGAIN_MOST = 3;

export type AttachmentLinks = {
  /** By `<attachment id>:<variant>`. */
  urls: Readonly<Record<string, string>>;
  /** What stands behind an address did not load: another one is asked for. */
  onBroken: (item: AttachmentLinkInput) => void;
};

/**
 * The addresses of the photos and stills on screen. They end after minutes, so they are asked for as
 * something comes into view, again when it is seen once more after that, and again when one turns out
 * to have ended. The person is told nothing of it, and none is ever stored.
 */
export function useAttachmentLinks(wanted: readonly AttachmentLinkInput[]): AttachmentLinks {
  const [links, setLinks] = useState<Readonly<Record<string, AttachmentLink>>>({});
  const [round, setRound] = useState(0);
  const asked = useRef(new Set<string>());
  /** Those whose address no longer opens anything, and how often each was asked for because of it. */
  const broken = useRef(new Map<string, { isDue: boolean; times: number }>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const held = useRef(links);
  useEffect(() => {
    held.current = links;
  });
  const askSoon = useCallback((ms: number) => {
    if (timer.current !== null) return;
    timer.current = setTimeout(() => {
      timer.current = null;
      setRound((count) => count + 1);
    }, ms);
  }, []);
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
      timer.current = null;
    },
    [],
  );
  useEffect(() => {
    const now = Date.now() + BEFORE_END_MS;
    const due = wanted
      .filter((item) => {
        const key = keyOf(item);
        const link = held.current[key];
        return (
          !asked.current.has(key) &&
          (link === undefined ||
            broken.current.get(key)?.isDue === true ||
            Date.parse(link.expiresAt) < now)
        );
      })
      .slice(0, LINKS_MOST);
    if (due.length === 0) return;
    for (const item of due) asked.current.add(keyOf(item));
    const done = (): void => {
      for (const item of due) asked.current.delete(keyOf(item));
    };
    roomRequests.links(due).then(
      (answer) => {
        done();
        for (const link of answer.links) {
          const was = broken.current.get(keyOf(link));
          if (was !== undefined) was.isDue = false;
        }
        setLinks((before) => ({
          ...before,
          ...Object.fromEntries(answer.links.map((link) => [keyOf(link), link])),
        }));
      },
      () => {
        done();
        askSoon(AGAIN_MS);
      },
    );
  }, [wanted, round, askSoon]);

  const onBroken = useCallback(
    (item: AttachmentLinkInput) => {
      const key = keyOf(item);
      const link = held.current[key];
      const times = broken.current.get(key)?.times ?? 0;
      if (link === undefined || times >= AGAIN_MOST) return;
      const hasEnded = Date.parse(link.expiresAt) <= Date.now();
      broken.current.set(key, { isDue: true, times: hasEnded ? times : times + 1 });
      askSoon(hasEnded ? 0 : AGAIN_MS);
    },
    [askSoon],
  );
  const urls = useMemo(
    () => Object.fromEntries(Object.entries(links).map(([key, { url }]) => [key, url])),
    [links],
  );
  return useMemo(() => ({ urls, onBroken }), [urls, onBroken]);
}

/** The address of one attachment as it is, asked for at the press: that of a file ends in a minute. */
export async function linkOf(attachmentId: string): Promise<string | null> {
  const { links } = await roomRequests.links([{ attachmentId, variant: 'full' }]);
  return links[0]?.url ?? null;
}

const saving = new Set<string>();

/** Asks for a file's address and hands the file to the person; false where that did not work. */
export async function saveAttachment({
  id,
  name,
  contentType,
}: Pick<ChatAttachment, 'id' | 'name' | 'contentType'>): Promise<boolean> {
  // A second press joins the first.
  if (saving.has(id)) return true;
  const isSameSession = holdSession();
  saving.add(id);
  try {
    const url = await linkOf(id);
    if (!isSameSession()) return true;
    if (url === null) return false;
    const outcome = await share.saveFile({ url, fileName: name ?? id, mimeType: contentType });
    return outcome === 'saved' || !isSameSession();
  } catch {
    return !isSameSession();
  } finally {
    saving.delete(id);
  }
}
