import { FIELD_REPORT_FIELDS, LIMITS } from '@citizenrun/shared';
import type { FieldReportField, TFunction } from '@citizenrun/shared';
import { useMemo, useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { FocusEvent, ViewStyle } from 'react-native';

import type { OfficeFieldReport } from '@/features/office/view-models/office.types';
import { Button } from '@/ui/components/button';
import { FormScroll } from '@/ui/components/form-scroll';
import { Notice } from '@/ui/components/notice';
import { RadioGroup } from '@/ui/components/radio-group';
import { Sheet } from '@/ui/components/sheet';
import { Text } from '@/ui/components/text';
import { TextField } from '@/ui/components/text-field';
import { space } from '@/ui/tokens';

import { OFFICE_TEST_IDS } from './office-test-ids';
import { errorSentence, reportFieldLabel } from './present-office';
import { SHEET_SCROLL_CONTENT, useSheetScroll } from './sheet-scroll';

export type FieldReportSheetProps = {
  open: boolean;
  /** Closes the sheet; the caller puts the report's state back. */
  onClose: () => void;
  fieldReport: OfficeFieldReport;
  /** True while the page is shown without a connection: a report cannot be sent. */
  stale: boolean;
  /**
   * The field the report starts on, when it is opened from that field's footing; null starts on no
   * choice, as a report opened from the sources does.
   */
  preset?: FieldReportField | null;
  t: TFunction;
};

/** The choice that names no field: the report is about the office as a whole. */
const WHOLE_OFFICE = 'whole';

const DETENTS = ['content', 'full'] as const;
const FORM: ViewStyle = { gap: space.x4, paddingTop: space.x2 };
const SENT: ViewStyle = { alignItems: 'flex-start', gap: space.x4, paddingTop: space.x2 };

/**
 * Keeps the form's scroll area from holding the focus (DS-focus). A browser lets a script focus an
 * area that scrolls, and a sheet starts its focus, and brings it back round from its last stop, on
 * the first thing in it that takes one. The area gives the focus up, so it goes on to the first
 * control of the form, which shows the focus ring.
 */
function passFocusOn(event: FocusEvent): void {
  const area = event.currentTarget;
  if (event.target === area && typeof area !== 'number') {
    area.blur();
  }
}

/** What was typed, with the space round it dropped; null when nothing is left. */
function typed(text: string): string | null {
  const trimmed = text.trim();
  return trimmed === '' ? null : trimmed;
}

/**
 * The field report: which value is wrong, what it should say and where that is written. The note
 * and the link live in this component alone and are dropped when the sheet closes; one of the two
 * is enough to send.
 */
export function FieldReportSheet({
  open,
  onClose,
  fieldReport,
  stale,
  preset = null,
  t,
}: FieldReportSheetProps): JSX.Element {
  const scroller = useSheetScroll(open);
  // What the person chose; until they choose, the field the report was opened on.
  const [chosen, setChoice] = useState<string | null>(null);
  const choice = chosen ?? preset;
  const [message, setMessage] = useState('');
  const [link, setLink] = useState('');

  const options = useMemo(
    () => [
      { value: WHOLE_OFFICE, label: t('office:report.wholeOffice') },
      ...FIELD_REPORT_FIELDS.map((field) => ({ value: field, label: reportFieldLabel(field, t) })),
    ],
    [t],
  );

  const close = (): void => {
    setChoice(null);
    setMessage('');
    setLink('');
    onClose();
  };

  const note = typed(message);
  const sourceUrl = typed(link);
  const empty = note === null && sourceUrl === null;
  const sending = fieldReport.status === 'sending';
  const failed = fieldReport.status === 'error';
  const linkRefused = failed && fieldReport.errorCode === 'link_invalid';

  const send = (): void => {
    fieldReport.onSubmit({
      field: FIELD_REPORT_FIELDS.find((field) => field === choice) ?? null,
      message: note,
      sourceUrl,
    });
  };

  let sendLabel = t('office:report.send');
  if (stale) {
    sendLabel = t('common:states.offlineAction');
  } else if (empty) {
    sendLabel = t('office:report.needOne');
  }

  return (
    <Sheet
      open={open}
      onClose={close}
      title={t('office:report.title')}
      detents={DETENTS}
      testID={OFFICE_TEST_IDS.reportSheet}
    >
      {fieldReport.status === 'sent' ? (
        <View style={SENT}>
          <Text role="body">{t('office:report.sent')}</Text>
          <Button
            variant="secondary"
            label={t('office:report.close')}
            onPress={close}
            testID={OFFICE_TEST_IDS.reportClose}
          />
        </View>
      ) : (
        <FormScroll
          style={scroller}
          contentContainerStyle={SHEET_SCROLL_CONTENT}
          keyboardShouldPersistTaps="handled"
          onFocus={passFocusOn}
          showsVerticalScrollIndicator={false}
        >
          <View style={FORM}>
            <RadioGroup
              label={t('office:report.field')}
              value={choice}
              options={options}
              onChange={setChoice}
              testID={OFFICE_TEST_IDS.reportField}
            />
            <TextField
              kind="multiline"
              label={t('office:report.message')}
              value={message}
              onChangeText={setMessage}
              maxLength={LIMITS.reportNoteChars}
              showCount={true}
              disabled={sending}
              testID={OFFICE_TEST_IDS.reportMessage}
            />
            <TextField
              kind="url"
              label={t('office:report.source')}
              value={link}
              onChangeText={setLink}
              disabled={sending}
              {...(linkRefused
                ? { status: 'error' as const, statusText: t('errors:link_invalid') }
                : {})}
              testID={OFFICE_TEST_IDS.reportLink}
            />
            {failed && !linkRefused ? (
              <Notice kind="error" text={errorSentence(fieldReport.errorCode, t)} />
            ) : null}
            <Button
              variant="primary"
              label={sendLabel}
              disabled={empty || stale}
              busy={sending}
              fullWidth={true}
              onPress={send}
              testID={OFFICE_TEST_IDS.reportSend}
            />
          </View>
        </FormScroll>
      )}
    </Sheet>
  );
}
