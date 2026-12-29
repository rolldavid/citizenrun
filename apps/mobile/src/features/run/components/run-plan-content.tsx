import { sentOrNull } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { useEffect, useRef, useState } from 'react';
import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { SourcesSheet } from '@/ui/components/sources-sheet';
import { showToast } from '@/ui/components/toast';
import { presentSources } from '@/ui/present';
import type { SourceEntry } from '@/ui/present';
import type { Layout } from '@/ui/shells/use-breakpoint';
import { space } from '@/ui/tokens';

import { AlertsBlock, showsAlerts } from './alerts-block';
import { BallotLineBlock } from './ballot-line-block';
import { CalendarBlock, useCalendarAddedToast } from './calendar-block';
import { ClosingBlocks } from './closing-blocks';
import { CostBlock } from './cost-block';
import { EligibilityBlock } from './eligibility-block';
import { FormSheet } from './form-sheet';
import { PaperworkBlock } from './paperwork-block';
import { PetitionBlock } from './petition-block';
import { PlanHeaderBlock } from './plan-header-block';
import { planDeadline, planWindows } from './present-run-plan';
import type { PlanData } from './present-run-plan';
import { PublicBlock } from './public-block';
import { errorSentence } from './run-plan-parts';
import { useFilingPresent } from './use-filing-present';
import { NextStep, StepsBlock, useChecklist } from './steps-block';
import { TrainingBlock } from './training-block';
import { WinBlock } from './win-block';

export type RunPlanContentProps = {
  data: PlanData;
  /** The plan is shown from the cache with no connection: nothing on it can be changed. */
  stale: boolean;
  /** The route is a sheet: a phone. */
  inSheet: boolean;
  breakpoint: Layout['breakpoint'];
};

// What the page gives a section above it. A section's own head keeps the same room over itself
// and no more, so two never add up.
const SECTION: ViewStyle = { marginTop: space.x6 };
// The first block starts where the screen's own top padding ends.
const FIRST: ViewStyle = {};
// A phone's sheet ends above the home indicator's own room; a page ends with room to rest.
const END: ViewStyle = { paddingBottom: space.x6 };
const END_SHEET: ViewStyle = { paddingBottom: space.x4 };

/** The refusals the plan says in a place of their own: by the public switch, and in the ended notice. */
const PLACED: ReadonlySet<ErrorCode> = new Set<ErrorCode>([
  'account_too_new',
  'public_limit',
  'declaration_hidden',
  'declaration_ended',
]);

/**
 * Says a change that failed for a reason with no place of its own, once each time it fails: a
 * step, a count or a switch changes only when the server answers, so a failure is never silent.
 */
function useFailureToast(sentence: string | null): void {
  const said = useRef<string | null>(null);
  useEffect(() => {
    if (sentence !== null && said.current !== sentence) {
      showToast({ kind: 'error', text: sentence, testID: 'run.error-toast' });
    }
    said.current = sentence;
  }, [sentence]);
}

/** One block of the plan: nothing at all where the block draws nothing. */
function Section({
  first = false,
  children,
}: {
  first?: boolean;
  children: ReactNode;
}): JSX.Element {
  return <View style={first ? FIRST : SECTION}>{children}</View>;
}

/** True where the calendar stands beside the plan, in the screen's right column. */
export function calendarIsAside(breakpoint: Layout['breakpoint']): boolean {
  return breakpoint === 'expanded';
}

/**
 * SCR-office-slug-run: the plan, block after block in the order a run goes: what stands in the
 * way, the office with the next step and its deadline, the ballot line, alerts, the rules for running, the steps, the
 * paperwork, the calendar, the petition, the votes to win, the cost, training, going public, and
 * the close. An office whose government has ended has no plan left to follow: the notice, the
 * office and the close alone (D-1111). One sources sheet serves the page; the form sheet stands last.
 */
export function RunPlanContent({
  data,
  stale,
  inSheet,
  breakpoint,
}: RunPlanContentProps): JSX.Element {
  const { t, ctx } = useFilingPresent(planWindows(data));
  const [sources, setSources] = useState<{ kind: 'deadline' | 'fee'; open: boolean } | null>(null);
  const { plan, declaration } = data;
  const checklist = useChecklist(plan);
  useFailureToast(
    data.errorCode === null || PLACED.has(data.errorCode) ? null : errorSentence(data.errorCode, t),
  );
  useCalendarAddedToast({ data, t });
  const block = { data, t, ctx };
  const write = {
    stale,
    writable: !stale && declaration.endedAt === null && data.errorCode !== 'declaration_ended',
  };

  let entries: SourceEntry[] = [];
  if (sources?.kind === 'deadline') {
    const proof = planDeadline(data)?.proof ?? null;
    entries = presentSources(
      proof === null ? {} : { closesOn: proof },
      [{ field: 'closesOn', label: t('run:track.closes') }],
      t,
      ctx,
    );
  } else if (sources?.kind === 'fee') {
    entries = presentSources(
      plan.fee.meta === null ? {} : { fee: plan.fee.meta },
      [{ field: 'fee', label: t('run:cost.fee') }],
      t,
      ctx,
    );
  }
  const openSources = (kind: 'deadline' | 'fee'): void => {
    setSources({ kind, open: true });
  };

  if (sentOrNull(declaration.office.endedOn) !== null) {
    return (
      <View style={inSheet ? END_SHEET : END}>
        <Section first={true}>
          <PlanHeaderBlock
            {...block}
            onOpenDeadlineSources={() => {
              openSources('deadline');
            }}
          />
        </Section>
        <Section>
          <ClosingBlocks {...block} {...write} />
        </Section>
      </View>
    );
  }

  return (
    <View style={inSheet ? END_SHEET : END}>
      <Section first={true}>
        <PlanHeaderBlock
          {...block}
          nextStep={<NextStep {...block} {...write} checklist={checklist} />}
          onOpenDeadlineSources={() => {
            openSources('deadline');
          }}
        />
      </Section>
      {plan.ballotLineOptions.length > 1 ? (
        <Section>
          <BallotLineBlock {...block} {...write} />
        </Section>
      ) : null}
      {showsAlerts(data.push) ? (
        <Section>
          <AlertsBlock {...block} />
        </Section>
      ) : null}
      <Section>
        <EligibilityBlock {...block} />
      </Section>
      <Section>
        <StepsBlock {...block} {...write} checklist={checklist} />
      </Section>
      <Section>
        <PaperworkBlock {...block} />
      </Section>
      {calendarIsAside(breakpoint) || data.calendar.events.length === 0 ? null : (
        <Section>
          <CalendarBlock {...block} />
        </Section>
      )}
      {plan.signatures.required.value === 0 ? null : (
        <Section>
          <PetitionBlock {...block} {...write} />
        </Section>
      )}
      <Section>
        <WinBlock {...block} />
      </Section>
      <Section>
        <CostBlock
          {...block}
          onOpenFeeSources={() => {
            openSources('fee');
          }}
        />
      </Section>
      {plan.trainingLinks.length === 0 ? null : (
        <Section>
          <TrainingBlock {...block} />
        </Section>
      )}
      <Section>
        <PublicBlock {...block} {...write} />
      </Section>
      <Section>
        <ClosingBlocks {...block} {...write} />
      </Section>
      <SourcesSheet
        open={sources?.open === true}
        onClose={() => {
          setSources((current) => (current === null ? null : { ...current, open: false }));
        }}
        title={t('office:sources.title')}
        sources={entries}
        caution={t('common:confirmBeforeFiling')}
        testID="run.sources-sheet"
      />
      <FormSheet {...block} />
    </View>
  );
}
