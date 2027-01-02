import type { UserSummary } from '@citizenrun/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import { ScrollView, View } from 'react-native';
import type { ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { SEALED } from '@/lib/private-chats';
import { Button } from '@/ui/components/button';
import { List } from '@/ui/components/list';
import { ROW_ROOM } from '@/ui/components/row-room';
import { Sheet } from '@/ui/components/sheet';
import { SheetHead } from '@/ui/components/sheet-head';
import { Text } from '@/ui/components/text';
import { useKeptForm } from '@/ui/components/use-kept-form';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { rule, size, space } from '@/ui/tokens';

import type { GroupChanges, RoomQuestion } from '../view-models/room.types';

import { useInboxT } from './inbox-t';
import { DIALOG_BODY, SHEET_BODY } from './new-chat-sheet';
import { PersonLine, personFace } from './person-line';
import { canBeAsked, changeLines, presentQuestion } from './present-question';
import type { ChangeLine } from './present-question';
import { SealedBar } from './sealed-bar';

const FULL = ['full'] as const;
const BAR: ViewStyle = { borderTopWidth: rule.hairline, paddingTop: space.x3, gap: space.x3 };
const HEAD: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x3 };
const WORDS: ViewStyle = { flex: 1, minWidth: 0, gap: space.x1 };
const TO_LIST: ViewStyle = { alignItems: 'flex-start' };
const ANSWERS: ViewStyle = { flexDirection: 'row', flexWrap: 'wrap', gap: space.x2 };
// Both answers have the same room and the same look: none is chosen for the person.
const ANSWER: ViewStyle = { flexGrow: 1, flexBasis: size.target * 2 };
const ROWS: ViewStyle = { ...ROW_ROOM.area, ...ROW_ROOM.content, paddingBottom: space.x4 };
const MANY: ViewStyle = { flex: 1, minHeight: 0, ...ROW_ROOM.area };
const BESIDE: ViewStyle = { paddingHorizontal: ROW_ROOM.content.paddingHorizontal };
const HEADING: ViewStyle = { paddingTop: space.x4 };
const DEVICE: ViewStyle = { paddingVertical: space.x2 };

/** Holds back presses that were meant for what stood in this place a moment before. */
function useSettled(): (press: () => void) => () => void {
  const since = useRef(0);
  useEffect(() => {
    since.current = Date.now();
  }, []);
  return useCallback(
    (press) => () => {
      if (Date.now() - since.current >= SEALED.questionRestMs) press();
    },
    [],
  );
}

function Line({ line, viewer }: { line: ChangeLine; viewer: UserSummary }): JSX.Element {
  const { t } = useInboxT();
  if (line.heading !== null) {
    return (
      <View style={HEADING}>
        <Text role="label" heading={3} testID="messages.question-group">
          {line.heading}
        </Text>
      </View>
    );
  }
  if ('device' in line) {
    return (
      <View style={DEVICE}>
        <Text role="body" testID="messages.question-device">
          {line.device}
        </Text>
      </View>
    );
  }
  return line.somebody === 'viewer' ? (
    <PersonLine user={viewer} note={t('messages:row.you')} testID="messages.question-person" />
  ) : (
    <PersonLine user={line.somebody} testID="messages.question-person" />
  );
}

/** Everybody a yes is about, by name and handle. It is read here, and answered in the question. */
function ChangesSheet({
  changes,
  viewer,
  open,
  onClose,
}: {
  changes: GroupChanges;
  viewer: UserSummary;
  open: boolean;
  onClose: () => void;
}): JSX.Element {
  const { t } = useInboxT();
  const isSheet = useKeptForm(open);
  const lines = changeLines(changes, t);
  const title = t('sealed:ask.listTitle');
  return (
    <Sheet
      open={open}
      onClose={onClose}
      detents={FULL}
      label={title}
      testID="messages.question-list"
    >
      <SheetHead
        title={title}
        takesFocus={false}
        onBack={null}
        onClose={onClose}
        closeLabel={t('common:done')}
        testID="messages.question-list"
      />
      <View style={isSheet ? SHEET_BODY : DIALOG_BODY}>
        {lines.length > SEALED.searchFrom ? (
          <View style={MANY}>
            <List<ChangeLine>
              items={lines}
              renderItem={(line) => (
                <View style={BESIDE}>
                  <Line line={line} viewer={viewer} />
                </View>
              )}
              keyOf={({ key }) => key}
              inset={ROW_ROOM.content.paddingHorizontal}
              status="end"
              testID="messages.question-rows"
            />
          </View>
        ) : (
          <ScrollView showsVerticalScrollIndicator={false}>
            <View style={ROWS}>
              {lines.map((line) => (
                <Line key={line.key} line={line} viewer={viewer} />
              ))}
            </View>
          </ScrollView>
        )}
      </View>
    </Sheet>
  );
}

/**
 * What only the person of this device can say about a private group, in the place of the message bar:
 * who reads the next message hangs on it. One question, what a yes means, and two answers that weigh
 * the same. What was typed waits behind it. Another question is drawn anew, with its list closed. One
 * that names nothing is not asked.
 */
export function RoomQuestionBar(props: {
  question: RoomQuestion;
  /** There is no connection: nothing can be answered. */
  stale: boolean;
}): JSX.Element {
  return canBeAsked(props.question) ? (
    <Asked key={props.question.key} {...props} />
  ) : (
    <SealedBar shut={{ reason: 'unsure' }} otherName={null} />
  );
}

function Asked({
  question: { key: asked, viewer, lead, changes, answering, onYes, onNo },
  stale,
}: {
  question: RoomQuestion;
  stale: boolean;
}): JSX.Element {
  const theme = useTheme();
  const { gutter } = useBreakpoint();
  const insets = useSafeAreaInsets();
  const { t, locale } = useInboxT();
  const settled = useSettled();
  const [isListOpen, setListOpen] = useState(false);
  const words = presentQuestion({ lead, changes }, { t, locale });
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
        {words.face === undefined ? null : personFace(words.face)}
        <View style={WORDS} aria-live="polite">
          <Text role="label" heading={2} testID="messages.question-asked">
            {words.question}
          </Text>
          {words.meaning === null ? null : (
            <Text role="caption" tone="secondary" testID="messages.question-means">
              {words.meaning}
            </Text>
          )}
        </View>
      </View>
      {words.toList === null ? null : (
        <View style={TO_LIST}>
          <Button
            variant="quiet"
            size="sm"
            label={words.toList}
            trailingIcon="chevronRight"
            onPress={() => {
              setListOpen(true);
            }}
            testID="messages.question-see"
          />
        </View>
      )}
      <View style={ANSWERS}>
        <View style={ANSWER}>
          <Button
            variant="secondary"
            size="lg"
            fullWidth={true}
            label={words.yes}
            busy={answering === 'yes'}
            disabled={held}
            onPress={settled(() => {
              onYes(asked);
            })}
            testID="messages.question-yes"
          />
        </View>
        <View style={ANSWER}>
          <Button
            variant="secondary"
            size="lg"
            fullWidth={true}
            label={words.no}
            busy={answering === 'no'}
            disabled={held}
            onPress={settled(() => {
              onNo(asked);
            })}
            testID="messages.question-no"
          />
        </View>
      </View>
      {words.toList === null ? null : (
        <ChangesSheet
          changes={changes}
          viewer={viewer}
          open={isListOpen}
          onClose={() => {
            setListOpen(false);
          }}
        />
      )}
    </View>
  );
}
