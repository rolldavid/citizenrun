import type { TFunction } from '@citizenrun/shared';
import { useRef, useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewInstance } from 'react-native';

import { IconButton } from '@/ui/components/icon-button';
import { Menu } from '@/ui/components/menu';

import { OFFICE_TEST_IDS } from './office-test-ids';

export type RunnerMenuProps = {
  /** The account that says it is running: the button and its menu are named by it. */
  handle: string;
  /** The page shows what it last loaded: a report is a write, so the button waits. */
  stale: boolean;
  /** Opens the report sheet on this person's declaration. */
  onReport: () => void;
  t: TFunction;
};

/**
 * The control at the end of a declared runner's row: a `more` button and the menu it opens, whose
 * one action reports the declaration. The menu stands by its button on a wide screen and is a sheet
 * on a phone.
 */
export function RunnerMenu({ handle, stale, onReport, t }: RunnerMenuProps): JSX.Element {
  const anchor = useRef<ViewInstance>(null);
  const [open, setOpen] = useState(false);
  const label = t('office:running.menu', { handle });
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
          testID={OFFICE_TEST_IDS.runnerMenu}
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
        testID={OFFICE_TEST_IDS.runnerMenuItems}
      />
    </>
  );
}
