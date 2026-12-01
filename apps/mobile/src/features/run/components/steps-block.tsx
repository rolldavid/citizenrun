import { formatNumber } from '@citizenrun/shared';
import type { RunPlanStep } from '@citizenrun/shared';
import { useState } from 'react';
import type { JSX } from 'react';
import { ScrollView, View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { ChecklistStep } from '@/ui/components/checklist-step';
import type { ChecklistStepProps } from '@/ui/components/checklist-step';
import { GroupCard } from '@/ui/components/group-card';
import { Link } from '@/ui/components/link';
import { SectionHeader } from '@/ui/components/section-header';
import { Sheet } from '@/ui/components/sheet';
import { Text } from '@/ui/components/text';
import { sourceDomain } from '@/ui/present';
import { space } from '@/ui/tokens';

import { FormRow } from './paperwork-block';
import { stepBody, stepDeadline, stepTestId, stepTitle } from './present-run-plan';
import { passFocusOn, SHEET_SCROLL_CONTENT, useSheetScroll } from './run-plan-parts';
import type { BlockProps, WriteState } from './run-plan-parts';
import { SheetSource } from './source-row';

const DETENTS = ['content', 'full'] as const;

const PART: ViewStyle = { marginTop: space.x3 };
const NOTE: ViewStyle = { marginTop: space.x4, gap: space.x1, alignItems: 'flex-start' };
const FORMS: ViewStyle = { marginTop: space.x6 };
const CAUTION: ViewStyle = { marginTop: space.x6 };

/** The signatures step's amount, while both the count and the need are known. */
function amountOf(
  step: RunPlanStep,
  { data, t, ctx }: BlockProps,
): NonNullable<ChecklistStepProps['amount']> | null {
  const { petition, signatures } = data.plan;
  const needed = signatures.required.value;
  if (
    step.id !== 'collect_signatures' ||
    petition.collected === null ||
    needed === null ||
    needed <= 0
  ) {
    return null;
  }
  const words = {
    collected: formatNumber(petition.collected, ctx.locale),
    needed: formatNumber(needed, ctx.locale),
  };
  return {
    value: Math.min(petition.collected, needed),
    max: needed,
    label:
      signatures.required.meta?.confidence === 'low'
        ? t('run:petition.about', words)
        : t('run:petition.known', words),
  };
}

/**
 * Block 6: the checklist, each step with its date, and the sheet a step opens: what it asks, the
 * date's source, the cited note, its forms and the caution. A step is marked done when the server
 * answers. The step has no disabled form, so while the plan cannot be changed its look stays and
 * its box does nothing; the notice at the top says why.
 */
export function StepsBlock(props: BlockProps & WriteState): JSX.Element {
  const { data, t, ctx, writable } = props;
  const scroller = useSheetScroll();
  // The step the sheet shows stays while the sheet closes over it.
  const [sheet, setSheet] = useState<{ id: string; open: boolean } | null>(null);
  const steps = [...data.plan.steps].sort((a, b) => a.order - b.order);
  const done = steps.filter((step) => step.done).length;
  const current = steps.find((step) => !step.done);
  const shown = sheet === null ? undefined : steps.find((step) => step.id === sheet.id);
  const forms =
    shown === undefined || typeof data.forms === 'string'
      ? []
      : data.forms.filter((entry) => shown.formKinds.includes(entry.form.kind));
  const noteDomain = shown?.note == null ? null : sourceDomain(shown.note.sourceUrl);
  const close = (): void => {
    setSheet((open) => (open === null ? null : { ...open, open: false }));
  };

  return (
    <View>
      <SectionHeader
        label={t('run:section.steps')}
        trailing={
          <Text role="meta" tone="secondary" tabular={true} testID="run.steps-progress">
            {t('run:steps.progress', { done, total: steps.length })}
          </Text>
        }
      />
      <GroupCard>
        {steps.map((step, index) => (
          <ChecklistStep
            key={step.id}
            title={stepTitle(step.id, t)}
            number={index + 1}
            done={step.done}
            current={step === current}
            onToggle={() => {
              if (writable) {
                data.onToggleStep(step.id, !step.done);
              }
            }}
            deadline={stepDeadline(step, t, ctx)}
            amount={amountOf(step, props)}
            href={null}
            onOpen={() => {
              setSheet({ id: step.id, open: true });
            }}
            partTestIDs={{ deadline: 'run.step-deadline' }}
            last={index === steps.length - 1}
            testID={stepTestId(step.id)}
          />
        ))}
      </GroupCard>
      <Sheet
        open={sheet?.open === true && shown !== undefined}
        onClose={close}
        {...(shown === undefined ? {} : { title: stepTitle(shown.id, t) })}
        detents={DETENTS}
        testID="run.step-sheet"
      >
        {shown === undefined ? null : (
          <ScrollView
            style={scroller}
            contentContainerStyle={SHEET_SCROLL_CONTENT}
            keyboardShouldPersistTaps="handled"
            onFocus={passFocusOn}
          >
            <Text role="body">{stepBody(shown.id, t)}</Text>
            {shown.deadlineSource === null ? null : (
              <View style={PART}>
                {/* The link opens outside the app: no sources sheet is laid over this sheet. */}
                <SheetSource
                  proof={shown.deadlineSource.meta}
                  t={t}
                  ctx={ctx}
                  onOpenSource={data.onOpenSource}
                  testID="run.step-source"
                />
              </View>
            )}
            {shown.note == null ? null : (
              <View style={NOTE}>
                <Text role="caption" selectable={true}>
                  {t('common:ui.sources.quote', { quote: shown.note.quote })}
                </Text>
                {noteDomain === null ? null : (
                  <Link
                    href={shown.note.sourceUrl}
                    external={true}
                    label={noteDomain}
                    testID="run.step-note-link"
                  >
                    {noteDomain}
                  </Link>
                )}
                {shown.note.ruleCitation === null ? null : (
                  <Text role="meta" tone="secondary" selectable={true}>
                    {shown.note.ruleCitation}
                  </Text>
                )}
              </View>
            )}
            {forms.length === 0 ? null : (
              <View style={FORMS}>
                <SectionHeader label={t('run:steps.formsHead')} level={3} />
                {forms.map((entry) => (
                  <FormRow
                    key={entry.form.id}
                    entry={entry}
                    t={t}
                    ctx={ctx}
                    form="inCard"
                    idPrefix="run.step-form"
                    onFill={(formId) => {
                      // One sheet at a time: this one closes before the form sheet opens.
                      close();
                      data.onOpenForm(formId);
                    }}
                  />
                ))}
              </View>
            )}
            {shown.deadlineSource === null ? null : (
              <View style={CAUTION}>
                <Text role="label">{t('common:confirmBeforeFiling')}</Text>
              </View>
            )}
          </ScrollView>
        )}
      </Sheet>
    </View>
  );
}
