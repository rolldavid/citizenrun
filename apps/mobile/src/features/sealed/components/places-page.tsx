import { useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { dayText } from '@/lib/private-chats';
import { Button } from '@/ui/components/button';
import { Dialog } from '@/ui/components/dialog';
import { ListRow } from '@/ui/components/list-row';
import { Notice } from '@/ui/components/notice';
import { SectionHeader } from '@/ui/components/section-header';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import type { LeavingHere, OwnPlace, PlacesReady } from '../view-models/places.types';

import { ScanLayer } from './layers';
import { hereText, placeText, usedText, waitText } from './present-places';
import { KeepChatsDialog } from './questions';
import { RemoveDialog } from './remove-dialog';
import { useSealedCtx } from './use-sealed-ctx';

const PAGE: ViewStyle = { gap: space.x6 };
const PART: ViewStyle = { gap: space.x3 };
const BUTTON: ViewStyle = { alignItems: 'flex-start' };
/** Where passkeys are added and taken off, beside the other ways to sign in. */
const PASSKEYS_PATH = '/settings/account';

function PlaceRow({
  place,
  canRemove,
  onAskRemove,
}: {
  place: OwnPlace;
  canRemove: boolean;
  onAskRemove: (id: string) => void;
}): JSX.Element {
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
        : {
            trailing: {
              kind: 'action',
              node: (
                <Button
                  variant="quiet"
                  size="sm"
                  label={t('places:remove')}
                  accessibilityLabel={t('places:removeNamed', { name })}
                  disabled={!canRemove}
                  onPress={() => {
                    onAskRemove(place.id);
                  }}
                  testID="sealed.remove"
                />
              ),
            } as const,
          })}
      testID="sealed.place"
    />
  );
}

type Leaving = { leaving: LeavingHere; title: string; hasPasskey: boolean };

/** The question before the chats leave this place. Who has no passkey is asked to keep them. */
function LeaveDialog({ asked }: { asked: Leaving | null }): JSX.Element | null {
  const { t } = useSealedCtx();
  // A dialog that is closing keeps its question.
  const [last, setLast] = useState(asked);
  if (asked !== null && asked.leaving !== last?.leaving) setLast(asked);
  const shown = asked ?? last;
  if (shown === null) return null;
  const { title, hasPasskey } = shown;
  const { state, onCancel, onKeep, onConfirm } = shown.leaving;
  const isOpen = asked !== null;
  if (!hasPasskey) {
    return (
      <KeepChatsDialog
        open={isOpen}
        before="remove"
        busy={!isOpen ? null : state === 'busy' ? 'leave' : state === 'keeping' ? 'keep' : null}
        isFailed={state === 'failed'}
        onClose={onCancel}
        onKeep={onKeep}
        onLeave={onConfirm}
      />
    );
  }
  const isBusy = isOpen && state === 'busy';
  return (
    <Dialog
      open={isOpen}
      onClose={onCancel}
      size="sm"
      title={title}
      dismissible={!isBusy}
      actions={[
        {
          label: t('common:cancel'),
          variant: 'quiet',
          onPress: onCancel,
          disabled: isBusy,
          testID: 'sealed.leave-cancel',
        },
        {
          label: t('places:remove'),
          variant: 'destructive',
          onPress: onConfirm,
          busy: isBusy,
          testID: 'sealed.leave-confirm',
        },
      ]}
      testID="sealed.leave-dialog"
    >
      {state === 'failed' ? (
        <Notice kind="error" text={t('errors:generic')} testID="sealed.leave-failed" />
      ) : null}
    </Dialog>
  );
}

/** The settings page of private chats: where they are open, and the passkeys that open them. */
export function PlacesPage({ data, stale }: { data: PlacesReady; stale: boolean }): JSX.Element {
  const ctx = useSealedCtx();
  const { t } = ctx;
  const { places, passkeys, waitsUntil, onScan } = data;
  const here = places.find(({ isThis }) => isThis);
  const words = here === undefined ? null : hereText(here.name, t);
  const canChange = !stale && waitsUntil === null;

  return (
    <View style={PAGE}>
      <View style={PART}>
        {data.isUnsure ? (
          <Notice kind="warning" text={t('places:unsure')} testID="sealed.unsure" />
        ) : null}
        <View>
          {places.map((place) => (
            <PlaceRow
              key={place.id}
              place={place}
              canRemove={canChange}
              onAskRemove={data.onAskRemove}
            />
          ))}
        </View>
        {waitsUntil === null ? null : (
          <Text role="caption" tone="secondary" testID="sealed.waits">
            {waitText(waitsUntil, ctx)}
          </Text>
        )}
        {onScan === null ? null : (
          <View style={BUTTON}>
            <Button
              variant="secondary"
              label={t('places:connectDevice')}
              disabled={!canChange}
              onPress={onScan}
              testID="sealed.add"
            />
          </View>
        )}
      </View>
      {passkeys.length === 0 ? null : (
        <View>
          <SectionHeader label={t('places:passkeys')} level={2} />
          {passkeys.map(({ id, addedAt }) => (
            <ListRow
              key={id}
              title={t('places:passkey')}
              subtitle={t('places:added', { day: dayText(addedAt, ctx) })}
              href={PASSKEYS_PATH}
              trailing={{ kind: 'chevron' }}
              testID="sealed.passkey"
            />
          ))}
        </View>
      )}
      {words === null ? null : (
        // It takes off this place alone, so it waits for nothing.
        <ListRow
          title={words.remove}
          destructive={true}
          onPress={data.onAskLeave}
          testID="sealed.leave"
        />
      )}
      <RemoveDialog removing={data.removing} />
      <LeaveDialog
        asked={
          data.leaving === null || words === null
            ? null
            : { leaving: data.leaving, title: words.ask, hasPasskey: passkeys.length > 0 }
        }
      />
      {data.scan === null ? null : <ScanLayer vm={data.scan} />}
    </View>
  );
}
