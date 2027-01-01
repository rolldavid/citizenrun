import { formatNumber } from '@citizenrun/shared';
import type { JSX } from 'react';
import { ScrollView, View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { SEALED } from '@/lib/private-chats';
import type { UserEntry } from '@/lib/view-models/common.types';
import { Button } from '@/ui/components/button';
import { Chip } from '@/ui/components/chip';
import { Notice } from '@/ui/components/notice';
import { Text } from '@/ui/components/text';
import { size, space } from '@/ui/tokens';

import type { ChosenPeople } from '../view-models/new-chat.types';

import { useInboxT } from './inbox-t';

const FOOT: ViewStyle = { gap: space.x3 };
// The line of chosen people keeps its room while it is empty, so the first choice moves nothing.
const LINE: ViewStyle = { minHeight: size.target, justifyContent: 'center' };
const CHIPS: ViewStyle = { alignItems: 'center', gap: space.x2 };

function calledOf({ user }: UserEntry): string {
  return user.name ?? user.handle;
}

/**
 * The foot of a choice of people: who is chosen, each with a way out, and the one button that goes
 * on. Whom the server refused is named here, with a press that leaves them out.
 */
export function ChosenFoot({
  chosen,
  label,
  busy,
  onGo,
  testID,
}: {
  chosen: ChosenPeople;
  label: string;
  busy: boolean;
  onGo: () => void;
  testID: string;
}): JSX.Element {
  const { t, locale } = useInboxT();
  const refused = chosen.entries.filter(({ user }) => chosen.refused.includes(user.id));
  const [first] = refused;
  return (
    <View style={FOOT}>
      {first === undefined ? null : (
        <Notice
          kind="error"
          text={
            refused.length === 1
              ? t('messages:newChat.refused', { name: calledOf(first) })
              : t('messages:newChat.refusedMany', { n: refused.length })
          }
          action={{
            label: t('messages:newChat.leaveOut'),
            onPress: chosen.onDropRefused,
            testID: 'messages.leave-out',
          }}
          testID="messages.refused"
        />
      )}
      <View style={LINE}>
        {chosen.entries.length === 0 ? (
          <Text role="caption" tone="secondary">
            {t('messages:newChat.nobody')}
          </Text>
        ) : (
          <ScrollView
            horizontal={true}
            keyboardShouldPersistTaps="handled"
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={CHIPS}
          >
            {chosen.entries.map((entry) => (
              <Chip
                key={entry.user.id}
                size="sm"
                onSurface={true}
                label={calledOf(entry)}
                removeLabel={t('messages:newChat.remove', { name: calledOf(entry) })}
                onRemove={() => {
                  chosen.onToggle(entry.user.id);
                }}
                testID="messages.chosen"
              />
            ))}
          </ScrollView>
        )}
      </View>
      {chosen.groupIsFull === true ? (
        <Text role="caption" tone="secondary" aria-live="polite" testID="messages.group-full">
          {t('sealed:group.full', { n: formatNumber(SEALED.groupMost, locale) })}
        </Text>
      ) : chosen.dayIsFull === true ? (
        <Text role="caption" tone="secondary" aria-live="polite" testID="messages.day-full">
          {t('sealed:group.dayFull', { n: formatNumber(SEALED.invitesADay, locale) })}
        </Text>
      ) : chosen.isFull ? (
        <Text role="caption" tone="secondary" aria-live="polite">
          {t('messages:newChat.full')}
        </Text>
      ) : null}
      <Button
        variant="primary"
        size="lg"
        fullWidth={true}
        label={label}
        busy={busy}
        disabled={chosen.entries.length === 0 || refused.length > 0}
        onPress={onGo}
        testID={testID}
      />
    </View>
  );
}
