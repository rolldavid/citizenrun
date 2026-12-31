import type { TFunction, UserSummary } from '@citizenrun/shared';
import { useCallback, useEffect, useRef } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { SEALED } from '@/lib/private-chats';
import { Button } from '@/ui/components/button';
import { Text } from '@/ui/components/text';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { rule, size, space } from '@/ui/tokens';

import type { GroupLead, RoomQuestion } from '../view-models/room.types';

import { useInboxT } from './inbox-t';
import { personFace } from './person-line';

const AT = '@';
const BAR: ViewStyle = { borderTopWidth: rule.hairline, paddingTop: space.x3, gap: space.x3 };
const HEAD: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x3 };
const WORDS: ViewStyle = { flex: 1, minWidth: 0, gap: space.x1 };
const ANSWERS: ViewStyle = { flexDirection: 'row', flexWrap: 'wrap', gap: space.x2 };
// Both answers have the same room and the same look: none is chosen for the person.
const ANSWER: ViewStyle = { flexGrow: 1, flexBasis: size.target * 2 };

/** Somebody by the name they gave themselves and the one nobody else can have. */
function whoOf(user: UserSummary | null, t: TFunction): string {
  if (user === null) return t('messages:members.hidden');
  return user.name === null
    ? AT + user.handle
    : t('sealed:ask.who', { name: user.name, handle: user.handle });
}
function calledOf(user: UserSummary | null, t: TFunction): string {
  return user === null ? t('messages:members.hidden') : (user.name ?? AT + user.handle);
}

type Words = { question: string; meaning: string; yes: string; no: string };

function leadWords(
  now: GroupLead,
  next: GroupLead,
  t: TFunction,
): Pick<Words, 'question' | 'meaning'> {
  const today =
    now === 'viewer' ? t('sealed:ask.youLead') : t('sealed:ask.leads', { who: whoOf(now, t) });
  return next === 'viewer'
    ? {
        question: t('sealed:ask.leadYou'),
        meaning: `${today} ${t('sealed:ask.leadYouMeans')}`,
      }
    : {
        question: t('sealed:ask.lead', { who: whoOf(next, t) }),
        meaning: `${today} ${t('sealed:ask.leadMeans', { name: calledOf(next, t) })}`,
      };
}

/** One question, what a yes means, and the word of the yes. */
export function questionWords(about: RoomQuestion['about'], t: TFunction): Words {
  switch (about.kind) {
    case 'comesIn':
      return {
        question: t('sealed:ask.comesIn', { who: whoOf(about.person, t) }),
        meaning: t('sealed:ask.comesInMeans'),
        yes: t('sealed:ask.letIn'),
        no: t('sealed:ask.no'),
      };
    case 'becomes':
      return about.role === 'admin'
        ? {
            question: t('sealed:ask.admin', { who: whoOf(about.person, t) }),
            meaning: t('sealed:ask.adminMeans'),
            yes: t('messages:members.makeAdmin'),
            no: t('sealed:ask.no'),
          }
        : {
            question: t('messages:members.ownerTitle', { name: whoOf(about.person, t) }),
            meaning: t('messages:members.ownerBody'),
            yes: t('messages:members.makeOwner'),
            no: t('sealed:ask.no'),
          };
    case 'leads': {
      const { question, meaning } = leadWords(about.now, about.next, t);
      const [first] = about.comeIn;
      const also =
        first === undefined
          ? null
          : about.comeIn.length === 1
            ? t('sealed:ask.alsoIn', { who: whoOf(first, t) })
            : t('sealed:ask.alsoInMany', { n: about.comeIn.length });
      return {
        question,
        meaning: also === null ? meaning : `${meaning} ${also}`,
        yes: t('sealed:ask.yes'),
        no: t('sealed:ask.noLead'),
      };
    }
  }
}

function faceOf(about: RoomQuestion['about']): JSX.Element | null {
  if (about.kind !== 'leads') return personFace(about.person);
  return about.next === 'viewer' ? null : personFace(about.next);
}

/** Holds back presses that were meant for what stood in this place a moment before. */
function useSettled(key: string): (press: () => void) => () => void {
  const since = useRef(0);
  useEffect(() => {
    since.current = Date.now();
  }, [key]);
  return useCallback(
    (press) => () => {
      if (Date.now() - since.current >= SEALED.questionRestMs) press();
    },
    [],
  );
}

/**
 * What only the person of this device can say about a private group, in the place of the message bar:
 * who reads the next message hangs on it. One question, what a yes means, and two answers that weigh
 * the same. What was typed waits behind it.
 */
export function RoomQuestionBar({
  question: { key, about, answering, onYes, onNo },
  stale,
}: {
  question: RoomQuestion;
  stale: boolean;
}): JSX.Element {
  const { t } = useInboxT();
  const theme = useTheme();
  const { gutter } = useBreakpoint();
  const insets = useSafeAreaInsets();
  const settled = useSettled(key);
  const { question, meaning, yes, no } = questionWords(about, t);
  const held = stale || answering !== null;
  return (
    <View
      style={[
        BAR,
        {
          backgroundColor: theme.color.bg,
          borderTopColor: theme.color.ruleSoft,
          paddingBottom: space.x3 + insets.bottom,
          paddingLeft: gutter + insets.left,
          paddingRight: gutter + insets.right,
        },
      ]}
      testID="messages.question"
    >
      <View style={HEAD}>
        {faceOf(about)}
        <View style={WORDS} aria-live="polite">
          <Text role="label" heading={2} testID="messages.question-asked">
            {question}
          </Text>
          <Text role="caption" tone="secondary" testID="messages.question-means">
            {meaning}
          </Text>
        </View>
      </View>
      <View style={ANSWERS}>
        <View style={ANSWER}>
          <Button
            variant="secondary"
            size="lg"
            fullWidth={true}
            label={yes}
            busy={answering === 'yes'}
            disabled={held}
            onPress={settled(onYes)}
            testID="messages.question-yes"
          />
        </View>
        <View style={ANSWER}>
          <Button
            variant="secondary"
            size="lg"
            fullWidth={true}
            label={no}
            busy={answering === 'no'}
            disabled={held}
            onPress={settled(onNo)}
            testID="messages.question-no"
          />
        </View>
      </View>
    </View>
  );
}
