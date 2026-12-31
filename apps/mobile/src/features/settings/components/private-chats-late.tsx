import { useEffect } from 'react';
import type { ComponentProps, JSX } from 'react';

import { onDemand } from '@/lib/on-demand';
import type { KeepFirst } from '@/lib/use-keep-first';

const code = onDemand(() => import('./private-chats-parts'));
type Parts = Awaited<ReturnType<typeof code.load>>;

/** Asks somebody to keep their private chats. Its code loads with the first question. */
export function KeepChatsPart({
  vm: { open, busy, isFailed, onClose, onKeep, onLeave },
  before,
}: {
  vm: KeepFirst;
  before: 'signOut' | 'remove';
}): JSX.Element | null {
  const { parts, failed } = code.useParts(open);
  // Code that does not come holds nobody back who logs out, for the chats stay. Removing them goes on
  // with a yes alone.
  const onMissing = before === 'signOut' ? onLeave : onClose;
  useEffect(() => {
    if (open && failed) onMissing();
  }, [failed, onMissing, open]);
  return parts === null ? null : (
    <parts.KeepChatsDialog
      open={open}
      before={before}
      busy={busy}
      isFailed={isFailed}
      onClose={onClose}
      onKeep={onKeep}
      onLeave={onLeave}
    />
  );
}

/** The part of the export that this device makes itself. */
export function OwnExportPart(props: ComponentProps<Parts['ExportBlock']>): JSX.Element | null {
  const { parts } = code.useParts();
  return parts === null ? null : <parts.ExportBlock {...props} />;
}
