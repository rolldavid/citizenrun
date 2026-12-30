import type { JSX, ReactNode, RefObject } from 'react';
import type { ViewInstance } from 'react-native';

import { DetailRow } from '@/ui/components/detail-row';

import { OFFICE_TEST_IDS } from './office-test-ids';
import type { OfficeDetailId } from '@citizenrun/shared/pages/office-parts';

/** One part of the office page behind its section link (C-DetailRow), named by its id. */
export function OfficeDetailRow({
  id,
  onToggle,
  ...row
}: {
  id: OfficeDetailId;
  title: string;
  /** The part at a glance; null for a part that says nothing shorter than itself. */
  line: string | null;
  open: boolean;
  onToggle: (id: OfficeDetailId) => void;
  children: (opener: RefObject<ViewInstance | null>) => ReactNode;
}): JSX.Element {
  return (
    <DetailRow
      {...row}
      onToggle={() => {
        onToggle(id);
      }}
      testID={`${OFFICE_TEST_IDS.detail}-${id}`}
    />
  );
}
