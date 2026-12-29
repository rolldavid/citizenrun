import { useEffect, useRef, useState } from 'react';

import type { AttachmentLink, AttachmentLinkInput } from './chat-types';
import { roomRequests } from './room-requests';

/** One request asks for this many at most. */
const LINKS_MOST = 20;
/** A link is asked for anew this long before it ends. */
const BEFORE_END_MS = 10_000;

function keyOf({ attachmentId, variant }: AttachmentLinkInput): string {
  return `${attachmentId}:${variant}`;
}

/**
 * The addresses of the photos and stills on screen, by `<attachment id>:<variant>`. They end after
 * minutes, so they are asked for as something comes into view, and again when it is seen once more
 * after that. What was not answered is asked for again when the view changes.
 */
export function useAttachmentLinks(
  wanted: readonly AttachmentLinkInput[],
): Readonly<Record<string, string>> {
  const [links, setLinks] = useState<Readonly<Record<string, AttachmentLink>>>({});
  const asked = useRef(new Set<string>());
  const held = useRef(links);
  useEffect(() => {
    held.current = links;
  });
  useEffect(() => {
    const now = Date.now() + BEFORE_END_MS;
    const due = wanted
      .filter((item) => {
        const link = held.current[keyOf(item)];
        return (
          !asked.current.has(keyOf(item)) &&
          (link === undefined || Date.parse(link.expiresAt) < now)
        );
      })
      .slice(0, LINKS_MOST);
    if (due.length === 0) return;
    for (const item of due) asked.current.add(keyOf(item));
    const done = (): void => {
      for (const item of due) asked.current.delete(keyOf(item));
    };
    roomRequests.links(due).then((answer) => {
      done();
      setLinks((before) => ({
        ...before,
        ...Object.fromEntries(answer.links.map((link) => [keyOf(link), link])),
      }));
    }, done);
  }, [wanted]);
  return Object.fromEntries(Object.entries(links).map(([key, { url }]) => [key, url]));
}

/** The address of one attachment as it is, asked for at the press: that of a file ends in a minute. */
export async function linkOf(attachmentId: string): Promise<string | null> {
  const { links } = await roomRequests.links([{ attachmentId, variant: 'full' }]);
  return links[0]?.url ?? null;
}
