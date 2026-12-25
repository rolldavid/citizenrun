import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { space } from '@/ui/tokens';

import { Button } from './button';
import { Notice } from './notice';
import { Sheet } from './sheet';
import { SheetScroll } from './sheet-scroll';
import { TextField } from './text-field';

export type ReplyEditorProps = {
  open: boolean;
  onClose: () => void;
  /** The sheet's heading, which names the topic. */
  title: string;
  value: string;
  onChange: (text: string) => void;
  /** What a reply may hold and where it appears. */
  helper: string;
  /** The most characters a reply holds. */
  max: 500;
  /** The most line breaks a reply holds. */
  maxLineBreaks: 5;
  /** What went wrong, where it is not about the text itself. */
  error: string | null;
  /** Why the text was refused, under the field. */
  fieldError: string | null;
  saveLabel: string;
  onSave: () => void;
  /** Only where a reply exists. */
  remove: { label: string; onPress: () => void } | null;
  /** A save or a removal is on its way. */
  busy: boolean;
  testID: string;
};

const FORM: ViewStyle = { gap: space.x4 };
const ACTIONS: ViewStyle = { marginTop: space.x4, gap: space.x3 };
const LINE_BREAK = '\n';

/** The text as it is stored: every kind of line break is one line break, and the ends are trimmed. */
function stored(text: string): string {
  return text.replace(/\r\n?/g, LINE_BREAK).trim();
}

/**
 * C-ReplyEditor: where the person who owns a profile writes, changes or removes their reply on a
 * topic. A sheet with one field of plain text and its counter, what a reply may hold, the message
 * of a refusal, and the buttons that save and remove. Save is off while the text is empty, too
 * long or holds too many line breaks. It has no formatting control and no preview, and it keeps
 * nothing: the text is its caller's.
 */
export function ReplyEditor({
  open,
  onClose,
  title,
  value,
  onChange,
  helper,
  max,
  maxLineBreaks,
  error,
  fieldError,
  saveLabel,
  onSave,
  remove,
  busy,
  testID,
}: ReplyEditorProps): JSX.Element {
  const text = stored(value);
  // Counted in characters, the unit the limit is written in.
  const length = Array.from(text).length;
  const tooManyBreaks = text.split(LINE_BREAK).length - 1 > maxLineBreaks;
  const cannotSave = length === 0 || length > max || tooManyBreaks;
  const fieldStatus =
    fieldError !== null
      ? { status: 'error' as const, statusText: fieldError }
      : tooManyBreaks
        ? { status: 'error' as const, statusText: helper }
        : {};

  return (
    <Sheet open={open} onClose={onClose} title={title} testID={testID}>
      <SheetScroll>
        <View style={FORM}>
          <TextField
            kind="multiline"
            label={title}
            labelHidden={true}
            value={value}
            onChangeText={onChange}
            helper={helper}
            maxLength={max}
            showCount={true}
            disabled={busy}
            {...fieldStatus}
            testID={`${testID}-field`}
          />
          {error === null ? null : <Notice kind="error" text={error} testID={`${testID}-error`} />}
        </View>
      </SheetScroll>
      <View style={ACTIONS}>
        <Button
          variant="primary"
          label={saveLabel}
          disabled={cannotSave}
          busy={busy}
          fullWidth={true}
          onPress={onSave}
          testID={`${testID}-save`}
        />
        {remove === null ? null : (
          <Button
            variant="destructive"
            label={remove.label}
            disabled={busy}
            fullWidth={true}
            onPress={remove.onPress}
            testID={`${testID}-remove`}
          />
        )}
      </View>
    </Sheet>
  );
}
