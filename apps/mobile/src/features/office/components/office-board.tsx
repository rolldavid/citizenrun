import type { JSX } from 'react';
import { View } from 'react-native';

import { SectionHeader } from '@/ui/components/section-header';

import { FactGrid } from './office-facts';
import { UnknownLine } from './office-missing';
import { useOfficeSheets } from './office-sheets';
import type { OfficeBlockProps } from './office-sheets';
import { presentBoard } from './present-office';

/**
 * Block 11: how many of the board's seats are up, how many make a majority and how its members
 * split, as tiles. The seats that are up open their footing. Nothing for an office that is not a
 * board.
 */
export function OfficeBoard({ data, t, ctx }: OfficeBlockProps): JSX.Element | null {
  const page = useOfficeSheets();
  const rows = presentBoard(data.office, t, { ctx, page, depth: data.depth });
  if (rows === null) {
    return null;
  }
  return (
    <View>
      <SectionHeader label={t('office:section.board')} />
      <FactGrid rows={rows} />
      <UnknownLine data={data} t={t} section="board" />
    </View>
  );
}
