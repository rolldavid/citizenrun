import { filledAt, formatDate, sentOrNull } from '@citizenrun/shared';
import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { DeadlineBlock } from '@/ui/components/deadline-block';
import { ElectionOfficeRow } from '@/ui/components/election-office-row';
import { Icon } from '@/ui/components/icon';
import { Link } from '@/ui/components/link';
import { Notice } from '@/ui/components/notice';
import { ROW_ROOM } from '@/ui/components/row-room';
import { SectionHeader } from '@/ui/components/section-header';
import { Text } from '@/ui/components/text';
import { WordSpace } from '@/ui/components/word-space';
import { presentDeadlineBlock } from '@/ui/present';
import { presentElectionOffice } from '@/ui/present/present-election-office';
import { size, space } from '@/ui/tokens';

import { KnownFacts } from './known-facts';
import { planDeadline, planPhase, presentTrackFacts } from './present-run-plan';
import type { BlockProps } from './run-plan-parts';
import { SheetSource } from './source-row';

type PlanHeaderBlockProps = BlockProps & {
  /** Opens the sources of the closing date. */
  onOpenDeadlineSources: () => void;
  /** What to do now: it stands right under the office, over its deadline. */
  nextStep?: ReactNode;
};

// The page cuts what is over its first line: the name's focus ring takes its room there.
const UNDER_EDGE: ViewStyle = { paddingTop: ROW_ROOM.content.paddingVertical };
const NOTICES: ViewStyle = { gap: space.x3, marginBottom: space.x6 };
// The office's name and its place are one target: never lower than the smallest one.
const TITLE: ViewStyle = { minHeight: size.target, gap: space.x1 };
const PLACE: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x1 };
const DEADLINE: ViewStyle = { marginTop: space.x4 };
const INCUMBENT: ViewStyle = { marginTop: space.x6 };

/**
 * Blocks 1 and 2: what stands in the way of the plan, said first; then the office, whose name and
 * place are the way to its page, and the next step; then its deadline with its date, its confidence,
 * its source, the caution and the election office it means, on one card; then the dates of a holder's
 * own track.
 */
export function PlanHeaderBlock({
  data,
  t,
  ctx,
  onOpenDeadlineSources,
  nextStep = null,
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
  if (endedOn === null && planPhase(data, ctx.now) === 'closed') {
    notices.push({ key: 'closed', kind: 'warning', text: t('run:notice.deadlinePassed') });
  }
  // Of an office that is no longer listed no election is looked for.
  const retired = endedOn === null && declaration.office.retiredAt !== null;
  if (retired) {
    notices.push({ key: 'retired', kind: 'warning', text: t('office:notice.retired') });
  }
  if (!retired && endedOn === null && endsOn === null && plan.election === null) {
    const filled = filledAt(declaration.office);
    notices.push({
      key: 'no-election',
      kind: 'info',
      text:
        filled === null
          ? t('run:notice.noElection')
          : filled === 'caucus'
            ? t('office:partySelection.caucus')
            : t('office:partySelection.partyMeeting'),
    });
  }
  if (declaration.hiddenAt !== null) {
    notices.push({ key: 'hidden', kind: 'info', text: t('run:notice.hidden') });
  }

  return (
    <View style={notices.length === 0 ? UNDER_EDGE : null}>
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
        label={t('common:ui.factTile.withCaption', {
          name: declaration.office.title,
          caption: declaration.office.jurisdiction.name,
        })}
        testID="run.office-link"
      >
        <View style={TITLE}>
          <Text role="title">{declaration.office.title}</Text>
          <WordSpace />
          <View style={PLACE}>
            <Text role="caption" tone="secondary">
              {declaration.office.jurisdiction.name}
            </Text>
            <Icon name="chevronRight" size="small" tone="secondary" />
          </View>
        </View>
      </Link>
      {nextStep}
      {block === null ? null : (
        <View style={DEADLINE}>
          {/* A window nobody knows is headed by its field's name: the tag under it says it is not
              known, and the block says so once. */}
          <DeadlineBlock
            {...block}
            headline={block.state === 'unknown' ? t('office:field.filingDeadline') : block.headline}
            // Whom the plan's "your election office" means, said once and first.
            office={
              electionOffice === null ? null : (
                <ElectionOfficeRow
                  {...electionOffice}
                  onOpenContact={data.onOpenContact}
                  testID="run.election-office"
                />
              )
            }
          />
        </View>
      )}
      {plan.incumbentTrack === null ? null : (
        <View style={INCUMBENT}>
          <SectionHeader label={t('run:track.incumbent')} level={3} />
          <KnownFacts
            facts={presentTrackFacts(plan.incumbentTrack, t, ctx)}
            idPrefix="run.incumbent"
            t={t}
          />
        </View>
      )}
    </View>
  );
}
