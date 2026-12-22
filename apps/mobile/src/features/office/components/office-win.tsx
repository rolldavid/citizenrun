import type { JSX } from 'react';

import { WinPath } from '@/ui/components/win-path';

import { useOfficeSheets } from './office-sheets';
import type { OfficeBlockProps } from './office-sheets';
import { presentWin } from './present-office-win';

/**
 * Block 3c: what it takes to win the office, under the deal (D-943, D-948). One card: the headline,
 * then the parts the API sends, each one sentence that opens its detail. A part that is switched
 * off is not sent and not drawn, and an office with no part has no block.
 */
export function OfficeWin({ data, t, ctx }: OfficeBlockProps): JSX.Element | null {
  const page = useOfficeSheets();
  const win = presentWin(data, t, ctx, page);
  return win === null ? null : <WinPath {...win} />;
}
