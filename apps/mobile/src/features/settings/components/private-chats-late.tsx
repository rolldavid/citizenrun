import type { ComponentProps, JSX } from 'react';

import { onDemand } from '@/lib/on-demand';

const code = onDemand(() => import('./private-chats-parts'));
type Parts = Awaited<ReturnType<typeof code.load>>;

/** Loads what the pages may draw, for what draws them at once. */
export const loadPrivateChatsParts = code.load;

/** The question before signing out loses the private chats. */
export function LosingQuestion(props: ComponentProps<Parts['SignOutDialog']>): JSX.Element | null {
  const { parts } = code.useParts();
  return parts === null ? null : <parts.SignOutDialog {...props} />;
}

/** The part of the export that this device makes itself. */
export function OwnExportPart(props: ComponentProps<Parts['ExportBlock']>): JSX.Element | null {
  const { parts } = code.useParts();
  return parts === null ? null : <parts.ExportBlock {...props} />;
}
