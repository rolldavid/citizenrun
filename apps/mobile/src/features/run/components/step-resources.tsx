import { officialFilingLink } from '@citizenrun/shared/filing-links';
import type { RunPlanStep, TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { RunFormEntry } from '@/features/run/view-models/run-plan.types';
import { Button } from '@/ui/components/button';
import { ElectionOfficeRow } from '@/ui/components/election-office-row';
import { ListRow } from '@/ui/components/list-row';
import { Notice } from '@/ui/components/notice';
import { OfficialLink } from '@/ui/components/official-link';
import { SectionHeader } from '@/ui/components/section-header';
import { Skeleton } from '@/ui/components/skeleton';
import { Text } from '@/ui/components/text';
import { WordSpace } from '@/ui/components/word-space';
import { officialRuleUrl } from '@/ui/present';
import { presentElectionOffice } from '@/ui/present/present-election-office';
import { size, space } from '@/ui/tokens';

import { filingInstructions } from './filing-instructions';
import { presentFormRow, stepFacts, stepHolds, stepRuleUrl } from './present-run-plan';
import type { StepFact } from './present-run-plan';
import type { BlockProps } from './run-plan-parts';
import { formsOfStep } from './step-forms';

const FACTS: ViewStyle = { marginTop: space.x4, gap: space.x3 };
const FACT: ViewStyle = { flexDirection: 'row', alignItems: 'center', minHeight: size.target };
const FACT_WORDS: ViewStyle = { flex: 1, minWidth: 0 };
const PART: ViewStyle = { marginTop: space.x6 };
const LINE: ViewStyle = { marginTop: space.x4 };

function formLabel(source: NonNullable<ReturnType<typeof officialFilingLink>>, t: TFunction) {
  switch (source.id) {
    case 'mn-affidavit':
      return { title: t('run:forms.mnAffidavit'), subtitle: t('run:forms.mnSource') };
    case 'ny-independent':
      return { title: t('run:forms.nyIndependent'), subtitle: t('run:forms.nySource') };
    case 'mo-primary-example':
      return { title: t('run:forms.moExample'), subtitle: t('run:forms.moSource') };
    case 'mi-affidavit':
      return { title: t('run:forms.miAffidavit'), subtitle: t('run:forms.miSource') };
    case 'mi-write-in':
      return { title: t('run:forms.miWriteIn'), subtitle: t('run:forms.miSource') };
  }
}

const FORM_ID = 'run.step-form';

type FormRowProps = {
  entry: RunFormEntry;
  t: TFunction;
  /** Opens the form sheet for a form that can be filled on the device. */
  onFill: (formId: string) => void;
};

/**
 * One official form: its title, the sheets a petition needs, and one small button. A form that can
 * be filled here opens the form sheet; any other opens its official page.
 */
function FormRow({ entry, t, onFill }: FormRowProps): JSX.Element {
  const row = presentFormRow(entry.form, t);
  const id = `${FORM_ID}-${entry.form.id}`;
  return (
    <ListRow
      form="inCard"
      title={row.title}
      {...(row.line === null ? {} : { subtitle: row.line })}
      trailing={{
        kind: 'action',
        node:
          row.action === 'fill' ? (
            <Button
              size="sm"
              variant="secondary"
              label={t('common:device.pdf.fill')}
              onPress={() => {
                onFill(entry.form.id);
              }}
              testID={`${id}-fill`}
            />
          ) : (
            <Button
              size="sm"
              variant="secondary"
              label={t('run:forms.open')}
              onPress={entry.onOpenOfficial}
              testID={`${id}-open`}
            />
          ),
      }}
      testID={id}
    />
  );
}

/** One fact of a step: what it is, its value, and the official text it stands in where there is one. */
function Fact({ fact, rule }: { fact: StepFact; rule: string | null }): JSX.Element {
  const url = officialRuleUrl(fact.sourceUrl);
  return (
    <View style={FACT}>
      <View style={FACT_WORDS} testID={`run.step-fact-${fact.key}`}>
        <Text role="caption" tone="secondary">
          {fact.label}
        </Text>
        <WordSpace />
        <Text role="bodyStrong" selectable={true}>
          {fact.value}
        </Text>
      </View>
      {url === null || url === rule ? null : (
        <OfficialLink href={url} label={fact.linkLabel} testID={`run.step-fact-${fact.key}-rule`} />
      )}
    </View>
  );
}

type StepResourcesProps = BlockProps & {
  step: RunPlanStep;
  /** The step's date is not one to act on: the office to ask is named. */
  dateUnsure: boolean;
  /** Opens the form sheet for a form that can be filled on the device. */
  onFill: (formId: string) => void;
};

/**
 * What a person needs to do one step, beside the step (D-1175): its fee and the other facts of it, its
 * official forms, the filing instructions and the office to file with or to ask. Nothing is drawn for
 * what is not known; while the forms load two rows wait, and a failed load offers to try again.
 */
export function StepResources({
  step,
  data,
  t,
  dateUnsure,
  onFill,
  ctx,
}: StepResourcesProps): JSX.Element {
  const facts = stepFacts(step, data, t, ctx);
  const holds = stepHolds(step, data);
  const forms = formsOfStep(data, step);
  const instructions = holds.instructions ? filingInstructions(data) : null;
  const link = officialFilingLink(data.declaration, data.plan);
  const listed = forms.some(({ form }) => form.sourceUrl.split('#')[0] === link?.url);
  const source = link !== null && holds.officialForm(link.id) && !listed ? link : null;
  const office =
    holds.office || dateUnsure ? presentElectionOffice(data.plan.electionOffice, t) : null;
  const waits = holds.forms && data.forms === 'loading';
  const failed = holds.forms && data.forms === 'error';
  return (
    <>
      {facts.length === 0 ? null : (
        <View style={FACTS}>
          {facts.map((fact) => (
            <Fact key={fact.key} fact={fact} rule={stepRuleUrl(step)} />
          ))}
        </View>
      )}
      {forms.length === 0 && source === null && !waits && !failed ? null : (
        <View style={PART}>
          <SectionHeader label={t('run:steps.formsHead')} level={3} />
          {waits ? (
            <View testID="run.forms-loading">
              <Skeleton shape="plainRow" />
              <Skeleton shape="plainRow" />
            </View>
          ) : null}
          {failed ? (
            <Notice
              kind="error"
              text={t('run:forms.loadFailed')}
              action={{
                label: t('common:ui.retry'),
                onPress: data.onRetryForms,
                testID: 'run.forms-retry',
              }}
            />
          ) : null}
          {forms.map((entry) => (
            <FormRow key={entry.form.id} entry={entry} t={t} onFill={onFill} />
          ))}
          {source === null ? null : (
            <ListRow
              form="inCard"
              {...formLabel(source, t)}
              trailing={{ kind: 'chevron' }}
              onPress={() => {
                data.onOpenSource(source.url);
              }}
              testID={`run.${source.id}`}
            />
          )}
        </View>
      )}
      {link?.confirmTownCalendar === true && holds.officialForm(link.id) ? (
        <View style={LINE}>
          <Text role="caption" tone="secondary">
            {t('run:forms.mnTownDates')}
          </Text>
        </View>
      ) : null}
      {instructions === null ? null : (
        <View style={PART}>
          <ListRow
            form="inCard"
            title={t('run:forms.instructions')}
            subtitle={t('run:forms.confirmEdition')}
            trailing={{ kind: 'chevron' }}
            onPress={() => {
              data.onOpenSource(instructions);
            }}
            testID="run.filing-instructions"
          />
        </View>
      )}
      {office === null ? null : (
        <View style={PART}>
          <SectionHeader label={t('run:steps.officeHead')} level={3} />
          <ElectionOfficeRow
            {...office}
            onOpenContact={data.onOpenContact}
            testID="run.step-office"
          />
        </View>
      )}
    </>
  );
}
