import { formatNumber } from '@citizenrun/shared';
import type { RunPlan, RunPlanStep } from '@citizenrun/shared';
import { useState } from 'react';
import type { JSX } from 'react';
import { ScrollView, View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { ChecklistStep } from '@/ui/components/checklist-step';
import type { ChecklistStepProps } from '@/ui/components/checklist-step';
import { DeadlineLine } from '@/ui/components/deadline-line';
import { GroupCard } from '@/ui/components/group-card';
import { useLineTarget } from '@/ui/components/line-target';
import { Link } from '@/ui/components/link';
import { ListRow } from '@/ui/components/list-row';
import { Notice } from '@/ui/components/notice';
import { Progress } from '@/ui/components/progress';
import { RowIcon } from '@/ui/components/row-icon';
import { SectionHeader } from '@/ui/components/section-header';
import { Sheet } from '@/ui/components/sheet';
import { Text } from '@/ui/components/text';
import { deadlineConflictText, sourceDomain } from '@/ui/present';
import { space } from '@/ui/tokens';

import { FormRow } from './paperwork-block';
import { stepBody, stepDeadline, stepTestId, stepTitle } from './present-run-plan';
import { passFocusOn, SHEET_SCROLL_CONTENT, useSheetScroll } from './run-plan-parts';
import type { BlockProps, WriteState } from './run-plan-parts';
import { SheetSource } from './source-row';
import { stepForms } from './step-forms';

const DETENTS = ['content', 'full'] as const;

const PART: ViewStyle = { marginTop: space.x3 };
const CHECKLIST_PROGRESS: ViewStyle = { marginBottom: space.x3 };
const FILTER: ViewStyle = { alignSelf: 'flex-end', marginTop: space.x1 };
const SUMMARY: ViewStyle = { gap: space.x2, marginBottom: space.x3 };
const NOTE: ViewStyle = { marginTop: space.x4, gap: space.x1, alignItems: 'flex-start' };
// The room of the note's link up to the words next to it: those under it would take a press first on a
// phone, so its target reaches over the quote only where a citation follows.
const OVER_CITATION = { bottom: space.x1 };
const UNDER_QUOTE = { top: space.x1 };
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

type Checklist = {
  steps: RunPlanStep[];
  current: RunPlanStep | undefined;
  done: number;
  sheet: { id: string; open: boolean } | null;
  open: (id: string) => void;
  close: () => void;
};

/** The shortcut and the full list share the same step order and one detail sheet. */
export function useChecklist(plan: RunPlan): Checklist {
  const [sheet, setSheet] = useState<Checklist['sheet']>(null);
  const steps = [...plan.steps].sort((a, b) => a.order - b.order);
  return {
    steps,
    current: steps.find((step) => !step.done),
    done: steps.filter((step) => step.done).length,
    sheet,
    open: (id) => {
      setSheet({ id, open: true });
    },
    close: () => {
      setSheet((current) => (current === null ? null : { ...current, open: false }));
    },
  };
}

type StepsProps = BlockProps & WriteState & { checklist: Checklist };

/** Keep notices and the route chooser first when the next action is uncertain. */
export function NextStep({ data, t, writable, checklist }: StepsProps): JSX.Element | null {
  const { plan } = data;
  const { current, steps, done, open } = checklist;
  if (
    !writable ||
    !current ||
    current.passed ||
    plan.filed ||
    data.saving === 'ballotLine' ||
    plan.election === null ||
    plan.deadlineConflict !== null ||
    (plan.phase !== 'open' && plan.phase !== 'not_open_yet') ||
    !plan.ballotLineOptions.some((option) => option.line === plan.ballotLine && option.available)
  ) {
    return null;
  }
  return (
    <View style={PART}>
      <ListRow
        form="floating"
        leading={<RowIcon name="arrow" />}
        title={stepTitle(current.id, t, plan.ballotLine)}
        subtitle={t('run:steps.next', { done, total: steps.length })}
        trailing={{ kind: 'chevron' }}
        onPress={() => {
          open(current.id);
        }}
        testID="run.next-step"
      />
    </View>
  );
}

/**
 * Block 6: the checklist, each step with its date, and the sheet a step opens: what it asks, the
 * date's source, the cited note, its forms and the caution. A step is marked done when the server
 * answers. The step has no disabled form, so while the plan cannot be changed its look stays and
 * its box does nothing; the notice at the top says why.
 */
export function StepsBlock(props: StepsProps): JSX.Element {
  const { data, t, ctx, writable } = props;
  const { steps, done, current, sheet, open, close } = props.checklist;
  const scroller = useSheetScroll(sheet?.open === true);
  const [hideDone, setHideDone] = useState(false);
  // Keep original step numbers even when previous steps are out of view.
  const canFilter = done > 0 && done < steps.length;
  const visible = steps
    .map((step, index) => ({ step, number: index + 1 }))
    .filter(({ step }) => !canFilter || !hideDone || !step.done);
  const shown = sheet === null ? undefined : steps.find((step) => step.id === sheet.id);
  const deadline = shown === undefined ? null : stepDeadline(shown, t, ctx);
  const amount = shown !== undefined && shown === current ? amountOf(shown, props) : null;
  const conflictFor = (step: RunPlanStep) =>
    data.plan.deadlineConflict?.find((entry) => entry.field === step.deadlineSource?.field);
  const disputed = shown === undefined ? undefined : conflictFor(shown);
  const conflict =
    disputed === undefined
      ? null
      : (deadlineConflictText([disputed], shown?.deadline?.timezone ?? null, t, ctx, 'step') ??
        t('run:steps.conflicting'));
  const forms = stepForms(data, shown);
  const noteLine = useLineTarget('body');
  const noteDomain = shown?.note == null ? null : sourceDomain(shown.note.sourceUrl);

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
        {steps.length === 0 ? null : (
          <View style={CHECKLIST_PROGRESS}>
            <Progress
              kind="steps"
              total={steps.length}
              done={done}
              label={t('run:steps.progress', { done, total: steps.length })}
            />
            {canFilter ? (
              <View style={FILTER}>
                <Button
                  size="sm"
                  variant="quiet"
                  label={hideDone ? t('run:steps.showDone') : t('run:steps.hideDone')}
                  onPress={() => {
                    setHideDone((value) => !value);
                  }}
                  testID="run.filter-steps"
                />
              </View>
            ) : null}
          </View>
        )}
        {visible.map(({ step, number }, index) => (
          <ChecklistStep
            key={step.id}
            title={stepTitle(step.id, t, data.plan.ballotLine)}
            number={number}
            done={step.done}
            current={step === current}
            onToggle={() => {
              if (writable) {
                data.onToggleStep(step.id, !step.done);
              }
            }}
            deadline={
              conflictFor(step) === undefined
                ? stepDeadline(step, t, ctx)
                : {
                    text: t('run:steps.conflicting'),
                    flagLabel: null,
                  }
            }
            amount={amountOf(step, props)}
            href={null}
            onOpen={() => {
              open(step.id);
            }}
            partTestIDs={{ deadline: 'run.step-deadline' }}
            last={index === visible.length - 1}
            testID={stepTestId(step.id)}
          />
        ))}
      </GroupCard>
      <Sheet
        open={sheet?.open === true && shown !== undefined}
        onClose={close}
        {...(shown === undefined ? {} : { title: stepTitle(shown.id, t, data.plan.ballotLine) })}
        detents={DETENTS}
        testID="run.step-sheet"
      >
        {shown === undefined ? null : (
          <ScrollView
            style={scroller}
            contentContainerStyle={SHEET_SCROLL_CONTENT}
            keyboardShouldPersistTaps="handled"
            onFocus={passFocusOn}
            showsVerticalScrollIndicator={false}
          >
            {conflict === null && deadline === null && amount === null ? null : (
              <View style={SUMMARY}>
                {conflict !== null ? (
                  <Notice kind="warning" text={conflict} testID="run.step-conflict" />
                ) : deadline === null ? null : (
                  <DeadlineLine variant="row" {...deadline} testID="run.step-due" />
                )}
                {amount === null ? null : (
                  <View>
                    <Progress kind="amount" {...amount} current={true} />
                    <Text role="caption" tone="secondary" hidden={true} testID="run.step-amount">
                      {amount.label}
                    </Text>
                  </View>
                )}
              </View>
            )}
            <Text role="body">{stepBody(shown.id, t, data.plan.ballotLine)}</Text>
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
                    drawn={noteLine}
                    room={shown.note.ruleCitation === null ? UNDER_QUOTE : OVER_CITATION}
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
