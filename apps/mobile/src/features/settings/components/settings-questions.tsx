import type { JSX } from 'react';

import { useHasWaiting } from '@/lib/use-has-waiting';
import { Dialog } from '@/ui/components/dialog';
import { Notice } from '@/ui/components/notice';

import type { SettingsViewModel } from '../view-models/settings.types';

import { KeepChatsPart } from './private-chats-late';
import type { SettingsT } from './settings-translation';

type Asked = NonNullable<Extract<SettingsViewModel, { status: 'ready' }>['data']['keepFirst']>;
/** One plain question: whether it stands, and its two answers. */
type Question = { open: boolean; onClose: () => void; onYes: () => void };

/**
 * What the settings list asks before it does something. The list stands beside every page of Settings,
 * so this code comes once the page is quiet, or with the press that needs it.
 */
export function SettingsQuestions({
  t,
  person,
  unsaved,
  removal,
  keepFirst,
}: {
  t: SettingsT;
  person: string | null;
  unsaved: Question;
  removal: Question;
  keepFirst: Asked | null;
}): JSX.Element {
  const isRemoving = removal.open || keepFirst?.remove.open === true;
  const hasUnsent = useHasWaiting(person, isRemoving);
  return (
    <>
      <Dialog
        open={unsaved.open}
        onClose={unsaved.onClose}
        size="sm"
        title={t('settings:unsaved.title')}
        body={t('settings:unsaved.body')}
        actions={[
          {
            label: t('settings:unsaved.keep'),
            variant: 'quiet',
            onPress: unsaved.onClose,
            testID: 'settings.unsaved-keep',
          },
          {
            label: t('settings:unsaved.discard'),
            variant: 'primary',
            onPress: unsaved.onYes,
            testID: 'settings.unsaved-discard',
          },
        ]}
        testID="settings.unsaved-dialog"
      />
      <Dialog
        open={removal.open}
        onClose={removal.onClose}
        size="sm"
        title={t('settings:chats.title')}
        {...(keepFirst?.isKept === true ? {} : { body: t('settings:chats.body') })}
        actions={[
          {
            label: t('common:cancel'),
            variant: 'quiet',
            onPress: removal.onClose,
            testID: 'settings.remove-chats-cancel',
          },
          {
            label: t('settings:chats.confirm'),
            variant: 'destructive',
            onPress: removal.onYes,
            testID: 'settings.remove-chats-confirm',
          },
        ]}
        testID="settings.remove-chats-dialog"
      >
        {hasUnsent ? (
          <Notice
            kind="warning"
            text={t('settings:chats.unsent')}
            testID="settings.remove-chats-unsent"
          />
        ) : null}
      </Dialog>
      {keepFirst === null ? null : (
        <>
          <KeepChatsPart vm={keepFirst.signOut} before="signOut" />
          <KeepChatsPart vm={keepFirst.remove} before="remove" hasUnsent={hasUnsent} />
        </>
      )}
    </>
  );
}
