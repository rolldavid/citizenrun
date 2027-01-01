import { useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { dayText } from '@/lib/private-chats';
import { Checkbox } from '@/ui/components/checkbox';
import { Dialog } from '@/ui/components/dialog';
import { Notice } from '@/ui/components/notice';
import { space } from '@/ui/tokens';

import type { RemovingPlace } from '../view-models/places.types';

import { NoSecretNotice } from './no-secret-notice';
import { keepName, placeText } from './present-places';
import { useSealedCtx } from './use-sealed-ctx';

const CONTENT: ViewStyle = { gap: space.x2 };
const NONE: readonly string[] = [];

/**
 * The question before a place or a passkey is taken off, and beside a place whether the passkeys
 * made there go too.
 * Nothing is ticked for the person: a passkey made on an old phone lives on in its manager.
 */
export function RemoveDialog({ removing }: { removing: RemovingPlace | null }): JSX.Element | null {
  const ctx = useSealedCtx();
  const { t } = ctx;
  // A dialog that is closing keeps its question.
  const [asked, setAsked] = useState(removing);
  const [chosen, setChosen] = useState(NONE);
  const [isOpen, setIsOpen] = useState(removing !== null);
  if (removing !== null && removing !== asked) setAsked(removing);
  if (isOpen !== (removing !== null)) {
    setIsOpen(removing !== null);
    // Each time it is asked, nothing is chosen.
    if (removing !== null) setChosen(NONE);
  }
  if (asked === null) return null;
  const isBusy = removing?.state === 'busy';
  const cannot = asked.state === 'cannotThis' || asked.state === 'cannotHere' ? asked.state : null;
  return (
    <Dialog
      open={removing !== null}
      onClose={asked.onCancel}
      size="sm"
      title={
        asked.name.kind === 'passkey'
          ? t('places:passkeyTitle', { day: dayText(asked.name.addedAt, ctx) })
          : t('places:removeTitle', { name: keepName(placeText(asked.name, t)) })
      }
      dismissible={!isBusy}
      actions={[
        {
          label: t('common:cancel'),
          variant: 'quiet',
          onPress: asked.onCancel,
          disabled: isBusy,
          testID: 'sealed.remove-cancel',
        },
        {
          label: t('places:remove'),
          variant: 'destructive',
          onPress: () => {
            asked.onConfirm(chosen);
          },
          busy: isBusy,
          testID: 'sealed.remove-confirm',
        },
      ]}
      testID="sealed.remove-dialog"
    >
      {asked.passkeys.length === 0 && asked.state !== 'failed' && cannot === null ? null : (
        <View style={CONTENT}>
          {asked.state === 'failed' ? (
            <Notice kind="error" text={t('errors:generic')} testID="sealed.remove-failed" />
          ) : null}
          <NoSecretNotice of={cannot} />
          {asked.passkeys.map(({ id, addedAt }) => {
            const label = t('places:passkeyToo', { day: dayText(addedAt, ctx) });
            return (
              <Checkbox
                key={id}
                checked={chosen.includes(id)}
                onChange={(isChosen) => {
                  setChosen((was) =>
                    isChosen ? [...was, id] : was.filter((passkey) => passkey !== id),
                  );
                }}
                label={label}
                labelText={label}
                disabled={isBusy}
                testID="sealed.passkey-too"
              />
            );
          })}
        </View>
      )}
    </Dialog>
  );
}
