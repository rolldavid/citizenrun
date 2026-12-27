import { formatDate, sentOrNull } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { DeadlineBlock } from '@/ui/components/deadline-block';
import { ElectionOfficeRow } from '@/ui/components/election-office-row';
import { FactTile } from '@/ui/components/fact-tile';
import { FactTiles } from '@/ui/components/fact-tiles';
import { Icon } from '@/ui/components/icon';
import { Link } from '@/ui/components/link';
import { Notice } from '@/ui/components/notice';
import { SectionHeader } from '@/ui/components/section-header';
import { Text } from '@/ui/components/text';
import { presentDeadlineBlock } from '@/ui/present';
import { presentElectionOffice } from '@/ui/present/present-election-office';
import { size, space } from '@/ui/tokens';

import { planDeadline, presentTrackFacts } from './present-run-plan';
import type { BlockProps } from './run-plan-parts';
import { SheetSource } from './source-row';

type PlanHeaderBlockProps = BlockProps & {
  /** Opens the sources of the closing date. */
  onOpenDeadlineSources: () => void;
};

const NOTICES: ViewStyle = { gap: space.x3, marginBottom: space.x6 };
// The office's name is the link's whole target: never lower than the smallest one.
const TITLE: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x2,
  minHeight: size.target,
};
const TITLE_WORDS: ViewStyle = { flexShrink: 1, minWidth: 0 };
const PLACE: ViewStyle = { marginTop: space.x1 };
const DEADLINE: ViewStyle = { marginTop: space.x4 };
// Nearer to the caution it belongs to than to what follows.
const ELECTION_OFFICE: ViewStyle = { marginTop: space.x2, marginBottom: space.x2 };
const INCUMBENT: ViewStyle = { marginTop: space.x6 };

/**
 * Blocks 1 and 2: what stands in the way of the plan, said first; then the office and its deadline
 * with its date, its confidence, its source and the caution; the election office it means; then the
 * dates of a holder's own track.
 */
export function PlanHeaderBlock({
  data,
  t,
  ctx,
  onOpenDeadlineSources,
}: PlanHeaderBlockProps): JSX.Element {
  const { declaration, plan } = data;
  const ended = declaration.endedAt !== null || data.errorCode === 'declaration_ended';
  const deadline = planDeadline(data);
  const block =
    deadline === null
      ? null
      : presentDeadlineBlock(
          {
            ...deadline,
            onOpenSource: onOpenDeadlineSources,
            itemKey: `run:${declaration.id}:deadline`,
            // The day count changes with the clock: the id says so, and a journey's shot masks it.
            testID: 'run.deadline-live',
            sourceTestID: 'run.deadline-source',
          },
          t,
          ctx,
        );
  const electionOffice = presentElectionOffice(plan.electionOffice, t, ctx);
  const notices: {
    key: string;
    kind: 'info' | 'warning';
    text: string;
    below?: JSX.Element;
  }[] = [];
  if (ended) {
    notices.push({ key: 'ended', kind: 'info', text: t('run:notice.ended') });
  }
  // The day the government ended says why there is no deadline and no election (D-1111).
  const endedOn = sentOrNull(declaration.office.endedOn);
  if (endedOn !== null) {
    notices.push({
      key: 'government-ended',
      kind: 'warning',
      text: t('run:notice.governmentEnded', {
        date: formatDate(endedOn, ctx.locale, 'long'),
      }),
    });
  }
  // Its last day while that is still to come: it says so with its source, and why there may be no
  // election to plan for.
  const ends = sentOrNull(plan.governmentEndsOn);
  const endsOn = endedOn === null && ends !== null ? ends.value : null;
  if (ends !== null && endsOn !== null) {
    const date = formatDate(endsOn, ctx.locale, 'long');
    notices.push({
      key: 'government-ends',
      kind: 'warning',
      text:
        plan.election === null
          ? t('run:notice.governmentEndsNoElection', { date })
          : t('run:notice.governmentEnds', { date }),
      below: (
        <SheetSource
          proof={ends.meta}
          t={t}
          ctx={ctx}
          onOpenSource={data.onOpenSource}
          testID="run.notice-government-ends-source"
        />
      ),
    });
  }
  if (endedOn === null && plan.phase === 'closed') {
    notices.push({ key: 'closed', kind: 'warning', text: t('run:notice.deadlinePassed') });
  }
  if (endedOn === null && endsOn === null && plan.election === null) {
    notices.push({ key: 'no-election', kind: 'info', text: t('run:notice.noElection') });
  }
  if (declaration.hiddenAt !== null) {
    notices.push({ key: 'hidden', kind: 'info', text: t('run:notice.hidden') });
  }

  return (
    <View>
      {notices.length === 0 ? null : (
        <View style={NOTICES}>
          {notices.map((notice) => (
            <Notice
              key={notice.key}
              kind={notice.kind}
              text={notice.text}
              below={notice.below}
              testID={`run.notice-${notice.key}`}
            />
          ))}
        </View>
      )}
      <Link
        href={data.officeHref}
        variant="bare"
        label={declaration.office.title}
        testID="run.office-link"
      >
        <View style={TITLE}>
          <View style={TITLE_WORDS}>
            <Text role="title">{declaration.office.title}</Text>
          </View>
          <Icon name="chevronRight" size="medium" tone="secondary" />
        </View>
      </Link>
      <View style={PLACE}>
        <Text role="caption" tone="secondary">
          {declaration.office.jurisdiction.name}
        </Text>
      </View>
      {block === null ? null : (
        <View style={DEADLINE}>
          {/* A window nobody knows is headed by its field's name: the tag under it says it is not
              known, and the block says so once. */}
          <DeadlineBlock
            {...block}
            headline={block.state === 'unknown' ? t('office:field.filingDeadline') : block.headline}
          />
          {/* Whom the plan's "your election office" means, said once and first. */}
          {electionOffice === null ? null : (
            <View style={ELECTION_OFFICE}>
              <ElectionOfficeRow
                {...electionOffice}
                onOpenContact={data.onOpenContact}
                testID="run.election-office"
              />
            </View>
          )}
        </View>
      )}
      {plan.incumbentTrack === null ? null : (
        <View style={INCUMBENT}>
          <SectionHeader label={t('run:track.incumbent')} level={3} />
          <FactTiles>
            {presentTrackFacts(plan.incumbentTrack, t, ctx).map((fact) => (
              <FactTile
                key={fact.key}
                label={fact.label}
                value={fact.value}
                valueRole="heading"
                line={null}
                testID={`run.incumbent-${fact.key}`}
              />
            ))}
          </FactTiles>
        </View>
      )}
    </View>
  );
}
