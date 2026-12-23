import type { JSX } from 'react';
import { View } from 'react-native';

import { WinPath } from '@/ui/components/win-path';

import { UnknownLine } from './office-missing';
import { useOfficeSheets } from './office-sheets';
import type { OfficeBlockProps } from './office-sheets';
import { presentWin } from './present-office-win';

/**
 * Block 3c: what it takes to win the office, under the deal (D-943, D-948). One card: the headline,
 * then the parts the API sends, each one sentence that opens its detail. A part nobody
 * knows is named in the line under the card; one that is switched off is not sent and not named, and
 * an office with no known part has no block.
 */
export function OfficeWin({ data, t, ctx }: OfficeBlockProps): JSX.Element | null {
  const page = useOfficeSheets();
  const win = presentWin(data, t, ctx, page);
  return win === null ? null : (
    <View>
      <WinPath {...win} />
      <UnknownLine data={data} t={t} section="win" />
    </View>
  );
}
