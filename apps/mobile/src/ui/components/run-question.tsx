import type { JSX } from 'react';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import type { IconName } from '@/ui/icons';
import { size, space } from '@/ui/tokens';

import { Button } from './button';
import { Icon } from './icon';
import { Notice } from './notice';
import { OfficeTile } from './office-tile';
import { NoHeldKey, useHears } from './run-press';
import { RunLimit, RunLimitAnswers } from './run-limit';
import type { RunLimitProps } from './run-limit';
import { Sheet } from './sheet';
import { SubjectRow } from './sign-up-subject';
import { Text } from './text';

export type RunQuestionProps = {
  open: boolean;
  /** Not now, Esc and a press outside. The focus goes back to what opened it. */
  onClose: () => void;
  /** The one press that starts a run, and the same press again after a failure. */
  onYes: () => void;
  office: {
    title: string;
    place: string;
    /** The day filing closes, as it is written; null where it is not known or has passed. */
    closes: string | null;
    illustration: string | null;
  };
  /** The server is being asked: the yes shows the wait, and nothing closes the question. */
  busy: boolean;
  /** The wait is long: the question can be closed, and what was sent goes on. */
  slow: boolean;
  /** What went wrong, in one sentence; `again` where the same press can still succeed. */
  failure: { text: string; again: boolean } | null;
  /** True where one more run makes as many as an account may have: said in one quiet line. */
  last: boolean;
  /** The offices one runs for, in the place of the question, where they are as many as may be. */
  limit: RunLimitProps | null;
  testID?: string;
};

const HEADING: ViewStyle = { marginTop: space.x4 };
const LINES: ViewStyle = { marginTop: space.x3, gap: space.x2 };
const LINE: ViewStyle = { flexDirection: 'row', alignItems: 'flex-start', gap: space.x3 };
const LINE_ICON: ViewStyle = { width: size.icon.medium, alignItems: 'center' };
const LINE_WORDS: ViewStyle = { flex: 1, minWidth: 0 };
const CLOSES: ViewStyle = { marginTop: space.x1 };
const LAST: ViewStyle = { marginTop: space.x4 };
// The words give way where the window is short, and the answers under them stay in it.
const SCROLLER: ViewStyle = { flexGrow: 0, flexShrink: 1 };
const FOOT: ViewStyle = { gap: space.x4 };
const ANSWERS: ViewStyle = { gap: space.x2 };

/**
 * C-RunQuestion: asked on every press on Run, before anything is sent. The office comes first, then
 * the question and what a yes means in three short lines, then the two answers. A dialog from medium
 * up and a sheet on a phone. The focus starts on the yes, so Enter confirms. With `limit` the same
 * frame holds C-RunLimit.
 */
export function RunQuestion({
  open,
  onClose,
  onYes,
  office,
  busy,
  slow,
  failure,
  last,
  limit,
  testID = 'run.question',
}: RunQuestionProps): JSX.Element {
  const { t } = useTranslation('run');
  const yes = useRef<ViewInstance>(null);
  const failed = failure !== null;
  const limited = limit !== null;
  const canAnswer = failure === null || failure.again;
  const held = busy && !slow;
  // The second click of a double click on Run meets the question that the first one opened.
  const hears = useHears(open);
  const say = (): void => {
    if (hears) onYes();
  };
  const close = (): void => {
    if (hears) onClose();
  };

  // Again after a failure: the button that waited could not hold the focus.
  useEffect(() => {
    if (!open || busy || limited) return undefined;
    // In the next frame, once the window of the question has taken note of where the focus was.
    const frame = requestAnimationFrame(() => {
      // Not on every platform's view, whatever the type says.
      const target: { focus?: () => void } | null = yes.current;
      if (typeof target?.focus === 'function') target.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [open, busy, failed, limited]);

  if (limit !== null) {
    const { yes: words, ends, ...rows } = limit;
    return (
      <Sheet
        open={open}
        onClose={close}
        label={limit.title}
        dialogWidth={size.signUpDialog}
        dismissible={!held}
        testID={testID}
        footer={
          <RunLimitAnswers
            ends={ends}
            failure={failure?.text ?? null}
            yes={words}
            ready={limit.chosen !== null}
            canAnswer={canAnswer}
            busy={busy}
            slow={slow}
            onYes={say}
            onClose={close}
            testID={testID}
          />
        }
      >
        <RunLimit {...rows} busy={busy} testID={testID} />
      </Sheet>
    );
  }

  const lines: readonly { icon: IconName; text: string }[] = [
    { icon: 'doc', text: t('question.plan') },
    { icon: 'lock', text: t('question.private') },
    { icon: 'info', text: t('question.yours') },
  ];

  return (
    <Sheet
      open={open}
      onClose={close}
      label={t('question.title')}
      dialogWidth={size.signUpDialog}
      dismissible={!held}
      testID={testID}
      footer={
        <NoHeldKey>
          <View style={FOOT}>
            {failure === null ? null : (
              <Notice kind="error" text={failure.text} testID={`${testID}-failure`} />
            )}
            <View style={ANSWERS}>
              {canAnswer ? (
                <Button
                  ref={yes}
                  variant="run"
                  size="lg"
                  fullWidth={true}
                  label={failed ? t('question.again') : t('question.yes')}
                  busy={busy}
                  testID={`${testID}-yes`}
                  onPress={say}
                />
              ) : null}
              <Button
                variant="quiet"
                size="lg"
                fullWidth={true}
                label={canAnswer && !busy ? t('question.no') : t('question.close')}
                disabled={held}
                testID={`${testID}-no`}
                onPress={close}
              />
            </View>
          </View>
        </NoHeldKey>
      }
    >
      <ScrollView style={SCROLLER} showsVerticalScrollIndicator={false}>
        <SubjectRow mark={<OfficeTile illustration={office.illustration} size="lg" />} ground="bg">
          <Text role="label">{office.title}</Text>
          <Text role="caption" tone="secondary">
            {office.place}
          </Text>
          {office.closes === null ? null : (
            <View style={CLOSES} testID={`${testID}-closes`}>
              <Text role="captionStrong">{t('question.closes', { date: office.closes })}</Text>
            </View>
          )}
        </SubjectRow>
        <View style={HEADING}>
          <Text role="title" heading={2}>
            {t('question.title')}
          </Text>
        </View>
        <View style={LINES}>
          {lines.map(({ icon, text }) => (
            <View key={icon} style={LINE}>
              <View style={LINE_ICON}>
                <Icon name={icon} size="medium" tone="secondary" />
              </View>
              <View style={LINE_WORDS}>
                <Text role="body" tone="secondary">
                  {text}
                </Text>
              </View>
            </View>
          ))}
        </View>
        {last ? (
          <View style={LAST} testID={`${testID}-last`}>
            <Text role="caption" tone="secondary">
              {t('question.last')}
            </Text>
          </View>
        ) : null}
      </ScrollView>
    </Sheet>
  );
}
