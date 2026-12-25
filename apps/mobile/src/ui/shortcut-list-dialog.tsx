import type { TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import { Dialog } from './components/dialog';
import { ListRow } from './components/list-row';
import { keyLabel, useShortcutList } from './shortcuts';

const TEST_IDS = {
  dialog: 'shortcuts.dialog',
  close: 'shortcuts.dialog-close',
  row: 'shortcuts.dialog-row',
} as const;

/**
 * The list `?` opens (PC6A-24): what each key that was live when it was pressed does, one row a
 * key, the sentence first and the key's name after it. The rows are text; the one control is the
 * button that closes the list, which `Esc` and a press outside do as well. While it stands the
 * screen's keys wait. Nothing is drawn before `?`.
 */
export function ShortcutListDialog({
  takesOver = false,
}: {
  /** It follows the frame that stood while its code loaded. */
  takesOver?: boolean;
}): JSX.Element | null {
  const { entries, close } = useShortcutList();
  const { t } = useTranslation('common');
  if (entries === null) {
    return null;
  }
  // The typed t accepts catalog keys only; the key's name is asked for as a plain string.
  const name = t as unknown as TFunction;
  return (
    <Dialog
      open={true}
      takesOver={takesOver}
      size="sm"
      title={t('ui.shortcuts.title')}
      dismissible={true}
      onClose={close}
      actions={[{ label: t('ui.close'), variant: 'quiet', onPress: close, testID: TEST_IDS.close }]}
      testID={TEST_IDS.dialog}
    >
      {entries.map((entry, index) => (
        <ListRow
          key={entry.key}
          size="compact"
          title={entry.description}
          trailing={{ kind: 'value', text: keyLabel(entry.key, name) }}
          divider={index < entries.length - 1}
          testID={TEST_IDS.row}
        />
      ))}
    </Dialog>
  );
}
