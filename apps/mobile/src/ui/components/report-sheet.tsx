import { LIMITS } from '@citizenrun/shared';
import { useEffect, useRef } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { FocusEvent, TextInputInstance, ViewStyle } from 'react-native';

import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { rule, size, space } from '@/ui/tokens';

import { Button } from './button';
import { FormScroll } from './form-scroll';
import { Link } from './link';
import { Notice } from './notice';
import { RadioGroup } from './radio-group';
import { Sheet } from './sheet';
import { Text } from './text';
import { TextField } from './text-field';
import { useKeptForm } from './use-kept-form';

export type ReportSheetProps = {
  open: boolean;
  onClose: () => void;
  /** "Report this post" */
  title: string;
  /** The reasons, in the order they are offered. */
  reasons: readonly { value: string; label: string; helper?: string }[];
  /** Null until the person picks one: the sheet never picks for them. */
  reason: string | null;
  onReasonChange: (value: string) => void;
  detail: string;
  onDetailChange: (value: string) => void;
  /** "Add details (optional)" */
  detailLabel: string;
  /** The field of the details takes the focus as it is drawn, in place of the first reason. */
  detailTakesFocus?: boolean;
  onDetailFocusChange?: (focused: boolean) => void;
  submitLabel: string;
  onSubmit: () => void;
  busy: boolean;
  /** Why the report was not taken. */
  error: string | null;
  /** After sending: this replaces the form. */
  sent: { title: string; body: string; doneLabel: string } | null;
  /** One line under the heading, before the reasons: what a report of this kind takes with it. */
  note?: string | null;
  /** Under the reasons, in order: the content policy. */
  links?: readonly { label: string; href: string; external: boolean; testID: string }[];
  testID: string;
};

const DETENTS = ['half', 'full'] as const;

/** The least height the form's scroll area keeps in a short window: three rows. */
const LEAST_HEIGHT = size.listRowMin * 3;

// The room a focus ring takes outside its control. A scroll area cuts what leaves it, so the area
// reaches that far past the form on every side and the form keeps its place.
const RING_ROOM = rule.focus + rule.focusGap;
// The form scrolls inside its sheet, and a short one takes its own height.
const SHRINKS: ViewStyle = { flexGrow: 0, flexShrink: 1, margin: -RING_ROOM };
const FORM: ViewStyle = { gap: space.x4, padding: RING_ROOM };
const LINKS: ViewStyle = { gap: space.x1 };
const ERROR: ViewStyle = { marginTop: space.x4 };
const SENT: ViewStyle = { alignItems: 'flex-start', gap: space.x3 };
const DONE: ViewStyle = { marginTop: space.x3 };

/**
 * The style of the form's scroll area. On a phone the sheet gives it the room it has. In the dialog
 * form the frame grows with what it holds, so the area stops at the window's height less the room
 * kept clear round the frame, the frame's own padding, the sheet's heading, the button under the
 * form and, when the report was refused, the notice over that button.
 */
function useScrollArea(open: boolean, refused: boolean): ViewStyle {
  const layout = useBreakpoint();
  if (useKeptForm(open)) {
    return SHRINKS;
  }
  const chrome =
    layout.gutter * 2 +
    space.x6 * 2 +
    space.x12 +
    space.x6 +
    size.button +
    (refused ? space.x4 + size.listRowMin : 0);
  return { ...SHRINKS, maxHeight: Math.max(LEAST_HEIGHT, layout.height - chrome) };
}

/**
 * Keeps the form's scroll area from holding the focus (DS-focus). A browser lets a script focus an
 * area that scrolls, and a sheet starts its focus on the first thing in it that takes one. The area
 * gives the focus up, so it goes on to the first reason.
 */
function passFocusOn(event: FocusEvent): void {
  const area = event.currentTarget;
  if (event.target === area && typeof area !== 'number') {
    area.blur();
  }
}

/**
 * C-ReportSheet: reporting a post, a comment, an account, a message or a listing. A sheet, and a
 * centered dialog on a wider window: a note where a report takes more with it than what was
 * pressed, the reasons as one choice, the links that explain the rules, a field
 * for details nobody has to fill, and the one button that sends. No reason is chosen for the
 * person, and the report cannot be sent without one. What is typed goes to the caller and nowhere
 * else, and nothing here says who reports. After sending, the form gives way to what happens next.
 */
export function ReportSheet({
  open,
  onClose,
  title,
  reasons,
  reason,
  onReasonChange,
  detail,
  onDetailChange,
  detailLabel,
  detailTakesFocus = false,
  onDetailFocusChange,
  submitLabel,
  onSubmit,
  busy,
  error,
  sent,
  note = null,
  links,
  testID,
}: ReportSheetProps): JSX.Element {
  const field = useRef<TextInputInstance>(null);
  useEffect(() => {
    if (!detailTakesFocus) return undefined;
    // After every layer that opened or left in this change has placed the focus: a sheet over a
    // dialog that opened with it gets it only once the dialog has let it go.
    const timer = setTimeout(() => {
      field.current?.focus();
    }, 0);
    return () => {
      clearTimeout(timer);
    };
  }, [detailTakesFocus]);
  const scroller = useScrollArea(open, error !== null);
  if (sent !== null) {
    // The sheet's own heading would say the question again: what was sent is the heading now.
    return (
      <Sheet open={open} onClose={onClose} testID={testID}>
        <View style={SENT}>
          <Text role="heading" heading={2} testID={`${testID}-sent`}>
            {sent.title}
          </Text>
          <Text role="body" tone="secondary">
            {sent.body}
          </Text>
          <View style={DONE}>
            <Button
              variant="primary"
              label={sent.doneLabel}
              onPress={onClose}
              testID={`${testID}-done`}
            />
          </View>
        </View>
      </Sheet>
    );
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={title}
      detents={DETENTS}
      testID={testID}
      footer={
        <Button
          variant="primary"
          label={submitLabel}
          fullWidth={true}
          disabled={reason === null}
          busy={busy}
          onPress={onSubmit}
          testID={`${testID}-submit`}
        />
      }
    >
      <FormScroll
        style={scroller}
        keyboardShouldPersistTaps="handled"
        onFocus={passFocusOn}
        showsVerticalScrollIndicator={false}
      >
        <View style={FORM}>
          {note === null ? null : (
            <Text role="caption" tone="secondary" testID={`${testID}-note`}>
              {note}
            </Text>
          )}
          <RadioGroup
            label={title}
            labelHidden={true}
            value={reason}
            options={reasons}
            onChange={onReasonChange}
            testID={`${testID}-reason`}
          />
          {links === undefined || links.length === 0 ? null : (
            <View style={LINKS}>
              {links.map((link) => (
                <Text key={link.testID} role="caption" tone="secondary">
                  <Link
                    href={link.href}
                    external={link.external}
                    variant="inline"
                    label={link.label}
                    testID={link.testID}
                  >
                    {link.label}
                  </Link>
                </Text>
              ))}
            </View>
          )}
          <TextField
            kind="multiline"
            label={detailLabel}
            value={detail}
            onChangeText={onDetailChange}
            maxLength={LIMITS.reportNoteChars}
            showCount={true}
            ref={field}
            {...(onDetailFocusChange === undefined ? {} : { onFocusChange: onDetailFocusChange })}
            testID={`${testID}-detail`}
          />
        </View>
      </FormScroll>
      {/* Outside the scroll area, over the button that was pressed: never scrolled out of sight. */}
      {error === null ? null : (
        <View style={ERROR}>
          <Notice kind="error" text={error} testID={`${testID}-error`} />
        </View>
      )}
    </Sheet>
  );
}
