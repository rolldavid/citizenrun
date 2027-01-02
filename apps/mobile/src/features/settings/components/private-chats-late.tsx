import { useEffect } from 'react';
import type { ComponentProps, JSX } from 'react';

import { onDemand } from '@/lib/on-demand';
import type { KeepFirst } from '@/lib/use-keep-first';

const code = onDemand(() => import('./private-chats-parts'));
type Parts = Awaited<ReturnType<typeof code.load>>;
type KeepBefore = ComponentProps<Parts['KeepChatsDialog']>['before'];

/** Asks somebody to keep their private chats. Its code loads with the first question. */
export function KeepChatsPart({
  vm: { open, busy, isFailed, cannot = null, onClose, onKeep, onLeave },
  before,
  hasUnsent = false,
  onMissing: onPlain,
}: {
  vm: KeepFirst;
  before: KeepBefore;
  /** A text that still waits to be sent goes with them. */
  hasUnsent?: boolean;
  /** Asks the plain question instead, should the code not come. */
  onMissing?: () => void;
}): JSX.Element | null {
  const { parts, failed } = code.useParts(open);
  // Code that does not come holds nobody back who logs out, for the chats stay. Removing them goes on
  // with a yes alone.
  const onMissing = before === 'signOut' ? onLeave : onClose;
  useEffect(() => {
    if (!open || !failed) return;
    onMissing();
    onPlain?.();
  }, [failed, onMissing, onPlain, open]);
  return parts === null ? null : (
    <parts.KeepChatsDialog
      open={open}
      before={before}
      busy={busy}
      isFailed={isFailed}
      cannot={cannot}
      hasUnsent={hasUnsent}
      onClose={onClose}
      onKeep={onKeep}
      onLeave={onLeave}
    />
  );
}

/** Lends the page a sign-in sheet, for what wants a new sign-in. Its code comes once the page is there. */
export function SignInFirstPart(): JSX.Element | null {
  const { parts } = code.useParts();
  return parts === null ? null : <parts.SignInFirstLayer />;
}

/** The part of the export that this device makes itself. */
export function OwnExportPart(props: ComponentProps<Parts['ExportBlock']>): JSX.Element | null {
  const { parts } = code.useParts();
  return parts === null ? null : <parts.ExportBlock {...props} />;
}
