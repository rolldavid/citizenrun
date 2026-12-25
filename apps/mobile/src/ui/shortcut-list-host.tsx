import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { onDemand } from '@/lib/on-demand';

import { EmptyState } from './components/empty-state';
import { Skeleton } from './components/skeleton';
import { OnDemandDialog } from './on-demand-dialog';
import { useShortcutList } from './shortcuts';
import { size } from './tokens';

// The list `?` opens loads the first time it is asked for, so its rows stay off every route's first
// load (D-1076).
const listCode = onDemand(() => import('./shortcut-list-dialog'));

// The place of one row, so the frame is as tall as the list it waits for.
const ROW: ViewStyle = { height: size.listRowCompact, justifyContent: 'center' };

/** Out of a screen reader's way: every loading row after the first, which says nothing new. */
const QUIET = {
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

/**
 * The shortcut list over the app, for as long as it is open. Its frame stands at the press of `?`,
 * with one loading row for each key, or with another try where the list's code does not come.
 */
export function ShortcutListHost({
  count,
  onClose,
}: {
  /** How many keys the list will name. */
  count: number;
  onClose: () => void;
}): JSX.Element {
  const { t } = useTranslation(['common', 'errors']);
  const load = listCode.useParts();
  return (
    <OnDemandDialog
      load={load}
      frame={{
        size: 'sm',
        title: t('common:ui.shortcuts.title'),
        dismissible: true,
        onClose,
        actions: [
          {
            label: t('common:ui.close'),
            variant: 'quiet',
            onPress: onClose,
            testID: 'shortcuts.dialog-close',
          },
        ],
        testID: 'shortcuts.dialog',
      }}
      waiting={
        <View testID="shortcuts.waiting">
          {Array.from({ length: count }, (_, index) => (
            <View key={index} style={ROW} {...(index === 0 ? null : QUIET)}>
              <Skeleton shape="line" />
            </View>
          ))}
        </View>
      }
      failed={(retry) => (
        <EmptyState
          kind="error"
          art="none"
          title={t('common:states.errorTitle')}
          body={t('errors:generic')}
          action={{ label: t('common:ui.retry'), onPress: retry, testID: 'shortcuts.retry' }}
          testID="shortcuts.failed"
        />
      )}
    >
      {(parts, takesOver) => <parts.ShortcutListDialog takesOver={takesOver} />}
    </OnDemandDialog>
  );
}

/** The shortcut list's place: nothing until `?` is pressed. */
export function ShortcutListSlot(): JSX.Element | null {
  const { entries, close } = useShortcutList();
  return entries === null ? null : <ShortcutListHost count={entries.length} onClose={close} />;
}
