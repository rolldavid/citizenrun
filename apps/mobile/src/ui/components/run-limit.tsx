import type { JSX, RefCallback } from 'react';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import { useTheme } from '@/ui/theme';
import { radius, rule, size, space } from '@/ui/tokens';

import { Button } from './button';
import { KeyGroup } from './key-group';
import { Notice } from './notice';
import { OfficeTile } from './office-tile';
import { Pressable } from './pressable';
import { useRadioKeys } from './radio-keys';
import { NoHeldKey } from './run-press';
import { Text } from './text';

/** One office the person runs for, as it is chosen to be dropped. */
export type RunLimitRow = {
  id: string;
  title: string;
  place: string;
  illustration: string | null;
  /** The next date of the run, or the day of its election where that is over. */
  date: string;
  /** How far the plan is, and who can see the run. */
  standing: string;
};

export type RunLimitProps = {
  /** "You're running for 3 offices". */
  title: string;
  /** What the most is, and what choosing does. */
  body: string;
  rows: readonly RunLimitRow[];
  /** The row to be dropped; null until one is chosen. Nothing is chosen for the person. */
  chosen: string | null;
  onChoose: (id: string) => void;
  /** What ends with the chosen run; before a choice, what ends with any. */
  ends: string;
  /** The words of the main button: what is dropped, and that the new run starts. */
  yes: string;
};

// The focus ring of a row is drawn round it, and the scrolling box cuts what stands outside it.
const RING_ROOM = rule.focus + rule.focusGap;
const SCROLLER: ViewStyle = { flexGrow: 0, flexShrink: 1, marginHorizontal: -RING_ROOM };
const SCROLLED: ViewStyle = { paddingHorizontal: RING_ROOM, paddingBottom: RING_ROOM };
const BODY: ViewStyle = { marginTop: space.x2 };
const ROWS: ViewStyle = { marginTop: space.x4, gap: space.x2 };
const ROW: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x3,
  padding: space.rowPadding,
  borderRadius: radius.row,
  borderWidth: rule.control,
};
const WORDS: ViewStyle = { flex: 1, minWidth: 0 };
const DATE: ViewStyle = { marginTop: space.x1 };
const CIRCLE: ViewStyle = {
  width: size.radio,
  height: size.radio,
  alignItems: 'center',
  justifyContent: 'center',
  borderWidth: rule.control,
  borderRadius: radius.full,
};
const DOT: ViewStyle = { width: size.radioDot, height: size.radioDot, borderRadius: radius.full };
const ANSWERS: ViewStyle = { gap: space.x3 };

function LimitRow({
  row,
  chosen,
  focusable,
  disabled,
  target,
  onChoose,
  testID,
}: {
  row: RunLimitRow;
  chosen: boolean;
  focusable: boolean;
  disabled: boolean;
  target: RefCallback<ViewInstance>;
  onChoose: () => void;
  testID: string;
}): JSX.Element {
  const theme = useTheme();
  const edge = chosen ? theme.color.brand : theme.color.rule;
  return (
    <Pressable
      ref={target}
      role="radio"
      label={row.title}
      hint={`${row.place}. ${row.date}. ${row.standing}.`}
      state={{ checked: chosen }}
      haptic="selection"
      // A row has a ground of its own, so it paints its fills itself.
      feedback="move"
      hover="none"
      radius={radius.row}
      focusable={focusable}
      disabled={disabled}
      testID={testID}
      onPress={onChoose}
    >
      {({ hovered, pressed }) => (
        <View
          style={[
            ROW,
            {
              backgroundColor: pressed
                ? theme.color.pressedBg
                : hovered
                  ? theme.color.hoverBg
                  : theme.color.bg,
              borderColor: edge,
            },
          ]}
        >
          <OfficeTile illustration={row.illustration} size="lg" />
          <View style={WORDS}>
            <Text role="label">{row.title}</Text>
            <Text role="caption" tone="secondary">
              {row.place}
            </Text>
            <View style={DATE}>
              <Text role="captionStrong">{row.date}</Text>
            </View>
            <Text role="caption" tone="secondary">
              {row.standing}
            </Text>
          </View>
          <View style={[CIRCLE, { backgroundColor: theme.color.surface, borderColor: edge }]}>
            {chosen ? <View style={[DOT, { backgroundColor: theme.color.brand }]} /> : null}
          </View>
        </View>
      )}
    </Pressable>
  );
}

/**
 * C-RunLimit: in the place of the question where a person runs for as many offices as one account
 * may. The offices as large rows, one press to choose the one to drop. The rows scroll where the
 * window is short. The focus starts on the first row.
 */
export function RunLimit({
  title,
  body,
  rows,
  chosen,
  onChoose,
  busy,
  testID,
}: Omit<RunLimitProps, 'yes' | 'ends'> & {
  busy: boolean;
  testID: string;
}): JSX.Element {
  const ids = rows.map((row) => row.id);
  const keys = useRadioKeys(ids, chosen, onChoose);
  const first = useRef<ViewInstance>(null);
  const count = rows.length;

  // When the rows come, and again when one of more than the limit has gone.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      // Not on every platform's view, whatever the type says.
      const target: { focus?: () => void } | null = first.current;
      if (typeof target?.focus === 'function') target.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [count]);

  return (
    <ScrollView
      style={SCROLLER}
      contentContainerStyle={SCROLLED}
      showsVerticalScrollIndicator={false}
    >
      <Text role="title" heading={2}>
        {title}
      </Text>
      <View style={BODY}>
        <Text role="body" tone="secondary">
          {body}
        </Text>
      </View>
      <KeyGroup
        role="radiogroup"
        accessibilityLabel={`${title}. ${body}`}
        testID={`${testID}-rows`}
        onKeyDown={keys.onKeyDown}
      >
        <View style={ROWS}>
          {rows.map((row, index) => (
            <LimitRow
              key={row.id}
              row={row}
              chosen={row.id === chosen}
              focusable={index === keys.stop}
              disabled={busy}
              target={(view) => {
                keys.refOf(index)(view);
                if (index === 0) first.current = view;
              }}
              testID={`${testID}-row-${row.id}`}
              onChoose={() => {
                if (row.id !== chosen) onChoose(row.id);
              }}
            />
          ))}
        </View>
      </KeyGroup>
    </ScrollView>
  );
}

/**
 * The foot of the sheet, which stays while the rows scroll: what ends, what went wrong, and the two
 * answers.
 */
export function RunLimitAnswers({
  ends,
  failure,
  yes,
  ready,
  canAnswer,
  busy,
  slow,
  onYes,
  onClose,
  testID,
}: {
  ends: string;
  failure: string | null;
  yes: string;
  /** False until a row is chosen. */
  ready: boolean;
  /** False where the server refused for good: only the way out is left. */
  canAnswer: boolean;
  busy: boolean;
  slow: boolean;
  onYes: () => void;
  onClose: () => void;
  testID: string;
}): JSX.Element {
  const { t } = useTranslation('run');
  return (
    <NoHeldKey>
      <View style={ANSWERS}>
        <View aria-live="polite" testID={`${testID}-ends`}>
          {canAnswer ? (
            <Text role="caption" tone="secondary">
              {ends}
            </Text>
          ) : null}
        </View>
        {failure === null ? null : (
          <Notice kind="error" text={failure} testID={`${testID}-failure`} />
        )}
        {canAnswer ? (
          <Button
            variant="run"
            size="lg"
            fullWidth={true}
            label={ready ? yes : t('limit.choose')}
            disabled={!ready}
            busy={busy}
            testID={`${testID}-yes`}
            onPress={onYes}
          />
        ) : null}
        <Button
          variant="quiet"
          size="lg"
          fullWidth={true}
          label={canAnswer && !busy ? t('question.no') : t('question.close')}
          disabled={busy && !slow}
          testID={`${testID}-no`}
          onPress={onClose}
        />
      </View>
    </NoHeldKey>
  );
}
