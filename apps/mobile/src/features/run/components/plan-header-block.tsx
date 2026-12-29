import { filledAt, formatDate, sentOrNull, sureWindow, trackDispute } from '@citizenrun/shared';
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

type PlanHeaderBlockProps = BlockProps & {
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
 * place are the way to its page, and the next step; then its deadline on one card, with the election
 * office to ask where there is no date to give; then the dates of a holder's own track.
 */
export function PlanHeaderBlock({
  data,
  t,
  ctx,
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
            itemKey: `run:${declaration.id}:deadline`,
            // The day count changes with the clock: the id says so, and a journey's shot masks it.
            testID: 'run.deadline-live',
          },
          t,
          ctx,
        );
  // The steps name the office to file with; it stands here only where the date is to be asked for.
  const electionOffice =
    block?.state === 'unknown' ? presentElectionOffice(plan.electionOffice, t) : null;
  const { incumbentTrack: own } = plan;
  const track =
    own === null
      ? []
      : presentTrackFacts(
          { ...own, ...sureWindow(own, trackDispute(own, plan.deadlineConflict)) },
          t,
          ctx,
        );
  const notices: { key: string; kind: 'info' | 'warning'; text: string }[] = [];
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
  // Its last day while that is still to come.
  const endsOn = endedOn === null ? (sentOrNull(plan.governmentEndsOn)?.value ?? null) : null;
  if (endsOn !== null) {
    notices.push({
      key: 'government-ends',
      kind: 'warning',
      text: t('run:notice.governmentEnds', { date: formatDate(endsOn, ctx.locale, 'long') }),
    });
  }
  if (endedOn === null && planPhase(data, ctx.now) === 'closed') {
    notices.push({ key: 'closed', kind: 'warning', text: t('run:notice.deadlinePassed') });
  }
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
          <DeadlineBlock
            {...block}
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
      {track.length === 0 ? null : (
        <View style={INCUMBENT}>
          <SectionHeader label={t('run:track.incumbent')} level={3} />
          <KnownFacts facts={track} idPrefix="run.incumbent" />
        </View>
      )}
    </View>
  );
}
