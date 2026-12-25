import type { TFunction } from '@citizenrun/shared';
import { officialFilingLink } from '@citizenrun/shared/filing-links';
import type { JSX } from 'react';
import { View } from 'react-native';

import type { RunFormEntry } from '@/features/run/view-models/run-plan.types';
import { Button } from '@/ui/components/button';
import { GroupCard } from '@/ui/components/group-card';
import { ListRow } from '@/ui/components/list-row';
import { Notice } from '@/ui/components/notice';
import { SectionHeader } from '@/ui/components/section-header';
import { Skeleton } from '@/ui/components/skeleton';
import { Text } from '@/ui/components/text';

import { filingInstructions } from './filing-instructions';
import { presentFormRow } from './present-run-plan';
import type { PresentCtx } from './present-run-plan';
import { ROWS } from './run-plan-parts';
import type { BlockProps } from './run-plan-parts';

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

type FormRowProps = {
  entry: RunFormEntry;
  t: TFunction;
  ctx: PresentCtx;
  /** 'floating': a row card on the page. 'inCard': on the surface of the sheet that holds it. */
  form: 'floating' | 'inCard';
  /** The row is `<idPrefix>-<form id>`, and its button that id with `-fill` or `-open`. */
  idPrefix: string;
  /** Opens the form sheet for a form that can be filled on the device. */
  onFill: (formId: string) => void;
};

/**
 * One official form: its title, when it was checked, the sheets a petition needs, and one small
 * button. A form that can be filled here opens the form sheet; any other opens its official page.
 */
export function FormRow({ entry, t, ctx, form, idPrefix, onFill }: FormRowProps): JSX.Element {
  const row = presentFormRow(entry.form, t, ctx);
  const id = `${idPrefix}-${entry.form.id}`;
  return (
    <ListRow
      form={form}
      title={row.title}
      subtitle={
        <>
          {row.lines.map((line) => (
            <Text key={line} role="caption" tone="secondary">
              {line}
            </Text>
          ))}
        </>
      }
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

/**
 * Block 7: the official forms of the run. While they load, three rows wait; when they cannot be
 * read, a notice offers to try again; when the office has none, one sentence says so.
 */
export function PaperworkBlock({ data, t, ctx }: BlockProps): JSX.Element {
  const { forms } = data;
  const instructions = filingInstructions(data);
  const source = officialFilingLink(data.declaration, data.plan);
  const showSource =
    source &&
    (typeof forms === 'string' ||
      !forms.some(({ form }) => form.sourceUrl.split('#')[0] === source.url));
  let body: JSX.Element | null;
  if (forms === 'loading') {
    body = (
      <View testID="run.forms-loading">
        <Skeleton shape="plainRow" />
        <Skeleton shape="plainRow" />
        <Skeleton shape="plainRow" />
      </View>
    );
  } else if (forms === 'error') {
    body = (
      <Notice
        kind="error"
        text={t('run:forms.loadFailed')}
        action={{
          label: t('common:ui.retry'),
          onPress: data.onRetryForms,
          testID: 'run.forms-retry',
        }}
      />
    );
  } else if (forms.length === 0) {
    body =
      showSource || instructions ? null : (
        <GroupCard>
          <Text role="body">{t('run:forms.none')}</Text>
        </GroupCard>
      );
  } else {
    body = (
      <View style={ROWS}>
        {forms.map((entry) => (
          <FormRow
            key={entry.form.id}
            entry={entry}
            t={t}
            ctx={ctx}
            form="floating"
            idPrefix="run.form"
            onFill={data.onOpenForm}
          />
        ))}
      </View>
    );
  }
  return (
    <View>
      <SectionHeader label={t('run:section.forms')} />
      <View style={ROWS}>
        {source && showSource ? (
          <ListRow
            form="floating"
            {...formLabel(source, t)}
            trailing={{ kind: 'chevron' }}
            onPress={() => {
              data.onOpenSource(source.url);
            }}
            testID={`run.${source.id}`}
          />
        ) : null}
        {source?.confirmTownCalendar ? (
          <GroupCard>
            <Text role="body">{t('run:forms.mnTownDates')}</Text>
          </GroupCard>
        ) : null}
        {instructions ? (
          <ListRow
            form="floating"
            title={t('run:forms.instructions')}
            subtitle={t('run:forms.confirmEdition')}
            trailing={{ kind: 'chevron' }}
            onPress={() => {
              data.onOpenSource(instructions);
            }}
            testID="run.filing-instructions"
          />
        ) : null}
        {body}
      </View>
    </View>
  );
}
