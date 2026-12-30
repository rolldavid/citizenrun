import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useElevation } from '@/ui/elevation';
import { radius } from '@/ui/tokens';

import { Icon } from './icon';
import { SubjectMark, SubjectRow } from './sign-up-subject';
import type { SignUpSubject } from './sign-up-subject';
import { pendingWords } from './sign-up-words';
import type { AccountActionKind } from './sign-up-words';
import { Text } from './text';

export type PendingActionRowProps = {
  /** What was pressed before signing up. */
  action: AccountActionKind;
  /** The office or the person it is about; null where the caller does not know it. */
  subject: SignUpSubject | null;
  testID?: string;
};

const CARD: ViewStyle = { width: '100%', borderRadius: radius.row };

/**
 * C-PendingActionRow: the action a person pressed before they signed up, kept in sight through
 * sign-in and every onboarding step, so nothing they asked for is lost. It is read as one line and
 * is not a control.
 */
export function PendingActionRow({
  action,
  subject,
  testID = 'pending-action',
}: PendingActionRowProps): JSX.Element {
  const { t } = useTranslation('common');
  const raised = useElevation('raised');
  const isDiscuss = action === 'discuss_office' || action === 'discuss_person';
  const next = isDiscuss ? t('ui.pending.discussion') : t('ui.pending.next');
  // A chat is asked for by the heading of the page: the row says whose it is.
  const words =
    isDiscuss && subject !== null ? subject.title : pendingWords(t, action, subject?.title ?? null);
  const place = isDiscuss ? (subject?.detail ?? null) : null;
  return (
    <View
      style={[CARD, raised]}
      accessible={true}
      role="group"
      aria-label={[next, words, place].filter((part) => part !== null).join('. ')}
      testID={testID}
    >
      <SubjectRow
        ground="surface"
        mark={subject === null ? null : <SubjectMark subject={subject} size="md" />}
        end={isDiscuss ? null : <Icon name="check" size="medium" tone="brand" />}
      >
        <Text role="meta" tone="secondary">
          {next}
        </Text>
        <Text role="label" numberOfLines={2}>
          {words}
        </Text>
        {place === null ? null : (
          <Text role="meta" tone="secondary" numberOfLines={2}>
            {place}
          </Text>
        )}
      </SubjectRow>
    </View>
  );
}
