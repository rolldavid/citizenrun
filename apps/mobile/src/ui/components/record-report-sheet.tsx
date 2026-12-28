import type { JSX } from 'react';
import { View } from 'react-native';
import type { FocusEvent, ViewStyle } from 'react-native';

import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';

import { Button } from './button';
import { FormScroll } from './form-scroll';
import { Notice } from './notice';
import { RadioGroup } from './radio-group';
import { FOOT_ROOM, ROW_ROOM } from './row-room';
import { Sheet } from './sheet';
import { Text } from './text';
import { TextField } from './text-field';
import { useKeptForm } from './use-kept-form';

export type RecordReportSheetProps = {
  open: boolean;
  onClose: () => void;
  title: string;
  /** What the report is about: a committee's name. */
  subject: string;
  /** The kind of source a report on this item is checked against. */
  accepted: string;
  /** What a report cannot ask for. */
  notAccepted: string;
  /** The reasons to choose from; with fewer than two no choice is drawn. */
  reasons: readonly { value: string; label: string }[];
  /** Null until the person chooses. */
  reason: string | null;
  onReasonChange: (value: string) => void;
  /** The link to the official source; `error` stands under the field. */
  source: {
    label: string;
    helper: string;
    value: string;
    error: string | null;
    onChange: (value: string) => void;
  };
  note: { label: string; value: string; onChange: (value: string) => void };
  /** A line for a report on a family's lines: where one vote or one measure is reported instead. */
  helper: string | null;
  submitLabel: string;
  onSubmit: () => void;
  busy: boolean;
  /** Why the report was not taken. */
  error: string | null;
  /** After sending: this replaces the form. */
  sent: { title: string; body: string; due: string; doneLabel: string } | null;
  testID: string;
};

/** The most characters a report's note holds. */
const NOTE_MAX = 1000;

/** The least a scrolling sheet shows of its form in a short window. */
const LEAST_HEIGHT = size.listRowMin * 3;

// A long form scrolls inside its sheet and a short one takes its own height.
const SHRINKS: ViewStyle = {
  flexGrow: 0,
  flexShrink: 1,
  ...ROW_ROOM.area,
  ...FOOT_ROOM.area,
};
const SHRUNK: ViewStyle = { ...ROW_ROOM.content, ...FOOT_ROOM.content };
const HEAD: ViewStyle = { marginBottom: space.x3 };
const UNDER: ViewStyle = { marginTop: space.x1 };
const FORM: ViewStyle = { gap: space.x4 };
const SENT: ViewStyle = { alignItems: 'flex-start', gap: space.x3 };
const DONE: ViewStyle = { marginTop: space.x3 };

/**
 * The style of the form's scroll area. On a phone the sheet gives it the room it has. In the dialog
 * form the frame grows with what it holds, so the area stops at the window's height less the
 * frame's own padding, the sheet's heading and the room kept clear round the frame.
 */
function useScrollArea(open: boolean): ViewStyle {
  const layout = useBreakpoint();
  if (useKeptForm(open)) {
    return SHRINKS;
  }
  const chrome = layout.gutter * 2 + space.x6 * 2 + space.x12;
  return { ...SHRINKS, maxHeight: Math.max(LEAST_HEIGHT, layout.height - chrome) };
}

/**
 * Keeps the form's scroll area from holding the focus (DS-focus). A browser lets a script focus an
 * area that scrolls, and a sheet starts its focus on the first thing in it that takes one. The area
 * gives the focus up, so it goes on to the first control of the form.
 */
function passFocusOn(event: FocusEvent): void {
  const area = event.currentTarget;
  if (event.target === area && typeof area !== 'number') {
    area.blur();
  }
}

/**
 * C-RecordReportSheet: reporting a problem with one item of the record. A sheet, and a centered
 * dialog on a wider window: its heading over the item's name, what a report is checked against and
 * what it cannot ask for, the reasons where there is more than one, the link to the official
 * source, an optional note, and the button that sends. No reason is chosen for the person, and the
 * report cannot be sent without a reason and a link. The link is only typed: it is never opened or
 * previewed. After sending, the form gives way to what happens next, in plain type. It asks for no
 * name and no address.
 */
export function RecordReportSheet({
  open,
  onClose,
  title,
  subject,
  accepted,
  notAccepted,
  reasons,
  reason,
  onReasonChange,
  source,
  note,
  helper,
  submitLabel,
  onSubmit,
  busy,
  error,
  sent,
  testID,
}: RecordReportSheetProps): JSX.Element {
  const scroller = useScrollArea(open);
  const incomplete = reason === null || source.value.trim() === '';

  return (
    <Sheet open={open} onClose={onClose} testID={testID}>
      {sent === null ? (
        <>
          <View style={HEAD}>
            <Text role="heading" heading={2}>
              {title}
            </Text>
            <View style={UNDER}>
              <Text role="caption" tone="secondary">
                {subject}
              </Text>
            </View>
          </View>
          <FormScroll
            style={scroller}
            contentContainerStyle={SHRUNK}
            keyboardShouldPersistTaps="handled"
            onFocus={passFocusOn}
            showsVerticalScrollIndicator={false}
          >
            <View style={FORM}>
              <View>
                <Text role="body">{accepted}</Text>
                <View style={UNDER}>
                  <Text role="caption" tone="secondary">
                    {notAccepted}
                  </Text>
                </View>
              </View>
              {reasons.length > 1 ? (
                <RadioGroup
                  label={title}
                  labelHidden={true}
                  value={reason}
                  options={reasons}
                  onChange={onReasonChange}
                  testID={`${testID}-reason`}
                />
              ) : null}
              <TextField
                kind="url"
                label={source.label}
                helper={source.helper}
                value={source.value}
                onChangeText={source.onChange}
                disabled={busy}
                {...(source.error === null
                  ? {}
                  : { status: 'error' as const, statusText: source.error })}
                testID={`${testID}-source`}
              />
              <TextField
                kind="multiline"
                label={note.label}
                value={note.value}
                onChangeText={note.onChange}
                maxLength={NOTE_MAX}
                showCount={true}
                disabled={busy}
                testID={`${testID}-note`}
              />
              {helper === null ? null : (
                <Text role="caption" tone="secondary">
                  {helper}
                </Text>
              )}
              {error === null ? null : (
                <Notice kind="error" text={error} testID={`${testID}-error`} />
              )}
              <Button
                variant="primary"
                label={submitLabel}
                disabled={incomplete}
                busy={busy}
                fullWidth={true}
                onPress={onSubmit}
                testID={`${testID}-send`}
              />
            </View>
          </FormScroll>
        </>
      ) : (
        <View style={SENT}>
          <Text role="title" heading={2} testID={`${testID}-sent`}>
            {sent.title}
          </Text>
          <Text role="body">{sent.body}</Text>
          <Text role="body">{sent.due}</Text>
          <View style={DONE}>
            <Button
              variant="primary"
              label={sent.doneLabel}
              onPress={onClose}
              testID={`${testID}-done`}
            />
          </View>
        </View>
      )}
    </Sheet>
  );
}
