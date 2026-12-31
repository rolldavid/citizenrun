import type { ComponentProps, JSX } from 'react';

import { onDemand } from '@/lib/on-demand';

const code = onDemand(() => import('./private-chats-parts'));
type Parts = Awaited<ReturnType<typeof code.load>>;

/** The part of the export that this device makes itself. */
export function OwnExportPart(props: ComponentProps<Parts['ExportBlock']>): JSX.Element | null {
  const { parts } = code.useParts();
  return parts === null ? null : <parts.ExportBlock {...props} />;
}
