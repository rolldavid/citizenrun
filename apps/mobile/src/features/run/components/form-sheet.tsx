import { formatDate } from '@citizenrun/shared';
import { useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { TextInputInstance, ViewStyle } from 'react-native';

import type { FormSource, RunPlanFill } from '@/features/run/view-models/run-plan.types';
import { Button } from '@/ui/components/button';
import { Checkbox } from '@/ui/components/checkbox';
import { FormScroll } from '@/ui/components/form-scroll';
import { Notice } from '@/ui/components/notice';
import { Sheet } from '@/ui/components/sheet';
import { Text } from '@/ui/components/text';
import { TextField } from '@/ui/components/text-field';
import { useKeptForm } from '@/ui/components/use-kept-form';
import { size, space } from '@/ui/tokens';

import {
  formFields,
  formInitialValues,
  formSourceId,
  formSourceLabel,
  toFillValues,
} from './present-run-plan';
import { passFocusOn, SHEET_SCROLL_CONTENT, useSheetScroll } from './run-plan-parts';
import type { BlockProps } from './run-plan-parts';

// SCR-office-slug-run, the form sheet. INV-11: what a person types here is held in this
// component's state, handed to `fill.onFill` and to nothing else, and dropped when the sheet closes.

type Typed = Readonly<Record<FormSource, string>>;
/** What the sheet holds for the form it is open for. */
type Held = {
  formId: string;
  text: Typed;
  remember: boolean;
  /** Whether the remembered details have been read into the fields. */
  readRemembered: boolean;
  /** Whether the sheet opened in a wide window. */
  openedWide: boolean;
};
type OutputAction = 'preview' | 'share' | 'print' | 'download';

const DETENTS = ['full'] as const;
const OUTPUTS = [
  'preview',
  'share',
  'print',
  'download',
] as const satisfies readonly OutputAction[];
const OUTPUT_IDS = {
  preview: 'run.fill-preview',
  share: 'run.fill-share',
  print: 'run.fill-print',
  download: 'run.fill-download',
} as const satisfies Record<OutputAction, string>;
const FIELD_ID = 'run.fill-field';

const PARTS: ViewStyle = { gap: space.x4, paddingBottom: space.x4 };
// The box's row runs the width of the form, so its label has room on a phone; the button under it
// keeps its own width.
const REMEMBER: ViewStyle = { gap: space.x1 };
const OUTCOME: ViewStyle = { gap: space.x3, paddingTop: space.x3 };
const BUTTONS: ViewStyle = { flexDirection: 'row', flexWrap: 'wrap', gap: space.x2 };
// A full-height sheet gives its content the room between its title and its footer.
const FILLS: ViewStyle = { flex: 1 };
/** The room kept under the fields for what a made form or a failure shows. */
const OUTCOME_ROOM = size.listRowMin * 3;

/**
 * The form sheet: a notice that nothing typed leaves the device, one field per detail the form
 * asks for, the choice to remember the name and address on this device, and the button that makes
 * the form. What a made form offers, and what went wrong, stand under the fields, always in view.
 */
export function FormSheet({ data, t, ctx }: BlockProps): JSX.Element {
  const { fill } = data;
  const isSheet = useKeptForm(fill !== null);
  const scroller = useSheetScroll(fill !== null, OUTCOME_ROOM);
  // The form the sheet shows stays while the sheet closes over it; what was typed does not.
  const [shown, setShown] = useState<RunPlanFill | null>(fill);
  const [held, setHeld] = useState<Held | null>(null);
  const view = fill ?? shown;
  const fields = view === null || view.form.fieldMap === null ? [] : formFields(view.form.fieldMap);

  if (fill === null) {
    if (held !== null) {
      // Closed: the typed details are dropped.
      setHeld(null);
    }
  } else if (held?.formId !== fill.form.id) {
    setShown(fill);
    setHeld({
      formId: fill.form.id,
      text: formInitialValues({ fields, data, remembered: fill.remembered }, t, ctx),
      remember: fill.remembered !== null,
      readRemembered: fill.remembered !== null,
      openedWide: !isSheet,
    });
  } else if (fill.remembered !== null && !held.readRemembered) {
    // The device's remembered details arrived after the sheet opened: they fill the name and the
    // address only while both are still empty.
    const empty = held.text.name === '' && held.text.address === '';
    const asked = new Set(fields.map((field) => field.source));
    setHeld({
      ...held,
      readRemembered: true,
      remember: empty ? true : held.remember,
      text: empty
        ? {
            ...held.text,
            name: asked.has('name') ? (fill.remembered.name ?? '') : '',
            address: asked.has('address') ? (fill.remembered.address ?? '') : '',
          }
        : held.text,
    });
  } else if (fill.remembered === null && held.readRemembered) {
    // Forgotten: the box is cleared with them, so the next form does not remember them again.
    setHeld({ ...held, readRemembered: false, remember: false });
  }

  const text = held?.text ?? null;

  // A sheet that opened in a wide window has no handle, so its first field takes the focus once the
  // sheet stands; one that is open as the window grows leaves the focus where it is.
  // It asks for it here and not as it mounts, so the sheet has first noted what opened it, and
  // gives the focus back there when it closes.
  const firstField = useRef<TextInputInstance>(null);
  const startsInField = fill !== null && held?.openedWide === true;
  useEffect(() => {
    if (startsInField) {
      firstField.current?.focus();
    }
  }, [startsInField]);
  const packet =
    view === null
      ? ''
      : t('forms:packetNotice', { date: formatDate(view.form.preparedOn, ctx.locale, 'long') });
  const filling = fill?.status === 'filling';
  const openOfficial =
    view === null
      ? undefined
      : {
          label: t('run:forms.open'),
          onPress: () => {
            data.onOpenSource(view.form.sourceUrl);
          },
          testID: 'run.fill-official',
        };

  let failure: JSX.Element | null = null;
  switch (fill?.failure) {
    case 'download_failed':
      failure = (
        <Notice
          kind="error"
          text={t('common:device.pdf.downloadFailed')}
          {...(openOfficial === undefined ? {} : { action: openOfficial })}
          testID="run.fill-failure"
        />
      );
      break;
    case 'changed':
      failure = (
        <Notice
          kind="error"
          text={t('common:device.pdf.formChanged')}
          {...(openOfficial === undefined ? {} : { action: openOfficial })}
          testID="run.fill-failure"
        />
      );
      break;
    case 'fill_failed':
      failure = (
        <Notice
          kind="error"
          text={t('common:device.pdf.fillFailed')}
          {...(openOfficial === undefined ? {} : { action: openOfficial })}
          testID="run.fill-failure"
        />
      );
      break;
    case 'output_failed':
      failure = (
        <Notice kind="error" text={t('common:device.pdf.outputFailed')} testID="run.fill-failure" />
      );
      break;
    case 'remember_failed':
      failure = (
        <Notice
          kind="error"
          text={t('common:device.pdf.rememberFailed')}
          testID="run.fill-failure"
        />
      );
      break;
    case 'forget_failed':
      failure = (
        <Notice kind="error" text={t('common:device.pdf.forgetFailed')} testID="run.fill-failure" />
      );
      break;
    case 'value_too_long':
      // Its field says so.
      break;
    case null:
    case undefined:
      break;
  }

  const outputLabel = (action: OutputAction): string => {
    switch (action) {
      case 'preview':
        return t('common:device.pdf.preview');
      case 'share':
        return t('common:device.pdf.share');
      case 'print':
        return t('common:device.pdf.print');
      case 'download':
        return t('common:device.pdf.download');
    }
  };
  const made = fill?.status === 'filled' ? fill : null;

  return (
    <Sheet
      open={fill !== null}
      onClose={() => {
        fill?.onClose();
      }}
      {...(view === null ? {} : { title: view.form.title })}
      detents={DETENTS}
      footer={
        <Button
          variant="primary"
          fullWidth={true}
          label={t('run:forms.make')}
          busy={filling}
          disabled={fill === null || filling || fill.failure === 'changed'}
          onPress={() => {
            if (fill === null || held === null) {
              return;
            }
            fill.onFill(toFillValues(held.text, fields), held.remember, packet);
          }}
          testID="run.fill-submit"
        />
      }
      testID="run.fill-sheet"
    >
      {view === null ? null : (
        <View style={isSheet ? FILLS : null}>
          <FormScroll
            style={scroller}
            contentContainerStyle={SHEET_SCROLL_CONTENT}
            keyboardShouldPersistTaps="handled"
            onFocus={passFocusOn}
            showsVerticalScrollIndicator={false}
          >
            <View style={PARTS}>
              <Notice kind="info" text={t('common:device.pdf.stayOnDevice')} />
              {view.form.checkByHand ? (
                <Notice kind="info" text={t('run:forms.checkByHand')} />
              ) : null}
              {text === null
                ? null
                : fields.map((field, index) => {
                    const label = formSourceLabel(field.source, t);
                    const tooLong =
                      fill?.failure === 'value_too_long' &&
                      fill.failureDetail?.source === field.source
                        ? fill.failureDetail
                        : null;
                    return (
                      <TextField
                        key={field.source}
                        label={label}
                        value={text[field.source]}
                        onChangeText={(value) => {
                          setHeld((current) =>
                            current === null
                              ? null
                              : { ...current, text: { ...current.text, [field.source]: value } },
                          );
                        }}
                        {...(field.maxLength === null ? {} : { maxLength: field.maxLength })}
                        {...(tooLong === null
                          ? {}
                          : {
                              status: 'error' as const,
                              statusText: t('common:device.pdf.valueTooLong', {
                                field: label,
                                max: tooLong.maxLength,
                              }),
                            })}
                        disabled={filling}
                        {...(index === 0 ? { ref: firstField } : {})}
                        testID={`${FIELD_ID}-${formSourceId(field.source)}`}
                      />
                    );
                  })}
              {view.rememberSupported && held !== null ? (
                <View style={REMEMBER}>
                  <Checkbox
                    checked={held.remember}
                    onChange={(remember) => {
                      setHeld((current) => (current === null ? null : { ...current, remember }));
                    }}
                    label={t('common:device.pdf.remember')}
                    labelText={t('common:device.pdf.remember')}
                    testID="run.fill-remember"
                  />
                  <Text role="caption" tone="secondary">
                    {t('common:device.pdf.rememberNote')}
                  </Text>
                  {view.remembered === null ? null : (
                    <Button
                      variant="quiet"
                      size="sm"
                      label={t('common:device.pdf.forget')}
                      onPress={view.onForget}
                      testID="run.fill-forget"
                    />
                  )}
                </View>
              ) : null}
            </View>
          </FormScroll>
          {failure === null && made === null ? null : (
            <View style={OUTCOME}>
              {failure}
              {made === null ? null : (
                <>
                  <Text role="caption" tone="secondary" testID="run.fill-packet">
                    {packet}
                  </Text>
                  <View style={BUTTONS}>
                    {OUTPUTS.filter((action) => made.outputs[action]).map((action) => (
                      <Button
                        key={action}
                        variant="secondary"
                        size="sm"
                        label={outputLabel(action)}
                        // Called inside the press and nothing before it: a browser opens the file
                        // only while it still counts the press as the person's own.
                        onPress={() => {
                          made.onOutput(action);
                        }}
                        testID={OUTPUT_IDS[action]}
                      />
                    ))}
                  </View>
                </>
              )}
            </View>
          )}
        </View>
      )}
    </Sheet>
  );
}
