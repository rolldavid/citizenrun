import type { JSX } from 'react';

import { dayText } from '@/lib/private-chats';
import { Button } from '@/ui/components/button';
import { ListRow } from '@/ui/components/list-row';
import type { ListRowProps } from '@/ui/components/list-row';
import { Text } from '@/ui/components/text';

import type { OwnPasskey, OwnPlace } from '../view-models/places.types';

import { hereText, madeText, placeText, usedText } from './present-places';
import { useSealedCtx } from './use-sealed-ctx';

// The rows of the places and of the passkeys, in Settings and in the question which are still theirs.

type Removing = { canRemove: boolean; onAskRemove: (id: string) => void };

/** The button at the end of a row; `label` says what it takes off to who cannot see the row. */
function removeButton(
  label: string,
  id: string,
  word: string,
  { canRemove, onAskRemove }: Removing,
): Pick<ListRowProps, 'trailing'> {
  return {
    trailing: {
      kind: 'action',
      // Names are short, and with larger text the list stays half as long.
      beside: true,
      node: (
        <Button
          variant="quiet"
          size="sm"
          label={word}
          accessibilityLabel={label}
          disabled={!canRemove}
          onPress={() => {
            onAskRemove(id);
          }}
          testID="sealed.remove"
        />
      ),
    },
  };
}

export function PlaceRow({ place, ...removing }: { place: OwnPlace } & Removing): JSX.Element {
  const ctx = useSealedCtx();
  const { t } = ctx;
  const name = placeText(place.name, t);
  return (
    <ListRow
      title={place.isThis ? hereText(place.name, t).title : name}
      subtitle={
        <Text role="caption" tone="secondary">
          {usedText(place, ctx)}
        </Text>
      }
      {...(place.isThis || place.isLeaving
        ? {}
        : removeButton(t('places:removeNamed', { name }), place.id, t('places:remove'), removing))}
      testID="sealed.place"
    />
  );
}

/** With `href` the row leads to where passkeys are changed; else it has the button of a place. */
export function PasskeyRow({
  passkey,
  ...rest
}: { passkey: OwnPasskey } & ({ href: string } | Removing)): JSX.Element {
  const ctx = useSealedCtx();
  const { t } = ctx;
  const leads = 'href' in rest;
  const made = madeText(passkey, ctx);
  const more: Pick<ListRowProps, 'trailing' | 'href'> = leads
    ? { href: rest.href, trailing: { kind: 'chevron' } }
    : passkey.isLeaving
      ? {}
      : removeButton(
          t('places:passkeyNamed', { day: dayText(passkey.addedAt, ctx) }),
          passkey.id,
          t('places:remove'),
          rest,
        );
  return (
    <ListRow
      title={t('places:passkey')}
      // A row that leads on says its line with its name; beside a button the line may break.
      subtitle={
        leads ? (
          made
        ) : (
          <Text role="caption" tone="secondary">
            {made}
          </Text>
        )
      }
      {...more}
      testID="sealed.passkey"
    />
  );
}
