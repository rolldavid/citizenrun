import { useRef, useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewInstance } from 'react-native';

import { IconButton } from '@/ui/components/icon-button';
import { Menu } from '@/ui/components/menu';

import { OFFICE_TEST_IDS } from './office-test-ids';
import { useOfficeT } from './use-office-t';

export type PersonRowMenuProps = {
  /** The person who filed: the button and its menu are named by them. */
  name: string;
  /** Opens the report sheet on this person's filing match. */
  onReport: () => void;
  /** The page shows what it last loaded: a report is a write, so the button waits. */
  stale?: boolean;
  testID: string;
};

/**
 * The `more` button of a filed-candidate row in block 15, opening a C-Menu with Report. The menu
 * stands by its button on a wide screen and is a sheet on a phone.
 */
export function PersonRowMenu({
  name,
  onReport,
  stale = false,
  testID,
}: PersonRowMenuProps): JSX.Element {
  const { t } = useOfficeT();
  const anchor = useRef<ViewInstance>(null);
  const [open, setOpen] = useState(false);
  const label = t('office:candidate.moreFor', { name });
  return (
    <>
      {/* The menu's anchor: a view of the button's own size, which a phone keeps in its tree. */}
      <View ref={anchor} collapsable={false}>
        <IconButton
          icon="more"
          variant="plain"
          size="md"
          label={stale ? t('common:states.offlineAction') : label}
          disabled={stale}
          onPress={() => {
            setOpen(true);
          }}
          testID={testID}
        />
      </View>
      <Menu
        open={open}
        onClose={() => {
          setOpen(false);
        }}
        anchor={anchor}
        items={[{ id: 'report', label: t('common:report'), icon: 'report', onSelect: onReport }]}
        label={label}
        testID={OFFICE_TEST_IDS.candidateMenuItems}
      />
    </>
  );
}
