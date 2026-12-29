import { assertNever, sentOrNull } from '@citizenrun/shared';
import { useIsFocused } from 'expo-router';
import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { errorSentence, useRunPresent } from '@/features/run/components/run-plan-parts';
import { useRunPlanReady } from '@/features/run/components/run-plan-ready-loader';
import { RunHost } from '@/features/run/screens/run-host';
import type { RunPlanViewModel } from '@/features/run/view-models/run-plan.types';
import { useRunPlanViewModel } from '@/features/run/view-models/use-run-plan-view-model';
import { dismissTo, drawsRouteSheet, goBack, useScreenFocused } from '@/lib/navigation';
import { drawnState } from '@/lib/on-demand';
import { head } from '@/platform/head';
import { EmptyState } from '@/ui/components/empty-state';
import { RouteSheet } from '@/ui/components/route-sheet';
import { Screen, ScreenVisit } from '@/ui/components/screen';
import type { ScreenProps } from '@/ui/components/screen';
import { Skeleton } from '@/ui/components/skeleton';
import { ToastOutlet } from '@/ui/components/toast';
import { useFocusBackOnLeave } from '@/ui/focus-back';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';

// SCR-office-slug-run: the run plan of one office. A sheet on a phone, a page on wider screens.

type FrameProps = {
  /** Where the close control and the back button lead. */
  onClose: () => void;
  offline?: boolean;
  aside?: ReactNode;
  children: ReactNode;
};

/** The rows the plan waits as, under the deadline's place. */
const WAITING_ROWS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;
/** Where a plan with no office to go back to leads. */
const HOME = '/';

// A full-screen state stands under the bar, as on the office page.
const STATE: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x8 };
const RING: ViewStyle = { marginBottom: space.x6 };

/**
 * The frame of every state: the screen at the page's width under a bar that names the plan. On a
 * phone the route is a sheet and the bar holds a close control; wider, a back button. The same
 * elements stand round the screen at every width, so a phone that is turned or opened out keeps
 * all the plan holds: what is typed, chosen and open in it, its scroll and the focus.
 */
function Frame(props: FrameProps): JSX.Element {
  const { t } = useRunPresent();
  const { breakpoint } = useBreakpoint();
  const inFront = useIsFocused();
  if (drawsRouteSheet()) {
    return (
      <RouteSheet
        label={t('run:title')}
        sheet={breakpoint === 'compact'}
        inFront={inFront}
        onLeave={props.onClose}
        testID="run.route-sheet"
      >
        {(close) => <PlanPage {...props} onClose={close} />}
      </RouteSheet>
    );
  }
  // The system's sheet starts below the status bar, so the plan keeps the insets of the view it
  // stands in and not the window's: for a page the two are the same.
  return (
    <SafeAreaProvider>
      <PlanPage {...props} />
    </SafeAreaProvider>
  );
}

/** The screen in the frame, whatever holds it. */
function PlanPage({ onClose, offline = false, aside, children }: FrameProps): JSX.Element {
  const { t } = useRunPresent();
  const { breakpoint } = useBreakpoint();
  const appBar: NonNullable<ScreenProps['appBar']> =
    breakpoint === 'compact'
      ? {
          variant: 'screen',
          title: t('run:title'),
          onBack: null,
          action: {
            icon: 'close',
            label: t('common:ui.sheet.close'),
            onPress: onClose,
            testID: 'run.close',
          },
        }
      : {
          variant: 'screen',
          title: t('run:title'),
          onBack: onClose,
          backLabel: t('common:ui.nav.back'),
        };
  return (
    <Screen
      width="page"
      appBar={appBar}
      offline={offline}
      {...(aside === undefined ? {} : { aside })}
      testID="run.sheet"
    >
      {children}
    </Screen>
  );
}

function leave(): void {
  goBack(HOME);
}

function RunPlanStates({ vm }: { vm: RunPlanViewModel }): JSX.Element {
  const { t, ctx } = useRunPresent();
  const { breakpoint } = useBreakpoint();
  const inSheet = breakpoint === 'compact';
  // No drawing inside a sheet: the sentence is enough there.
  const art = inSheet ? 'none' : 'chair';
  // What draws a ready plan arrives on demand: the loading blocks keep its place until then.
  const shown = drawnState(vm, useRunPlanReady());
  switch (shown.status) {
    case 'loading':
      return (
        <Frame onClose={leave}>
          <View testID="run.loading">
            <View style={RING}>
              <Skeleton shape="block" width={size.deadlineRingMin} height={size.deadlineRingMin} />
            </View>
            {WAITING_ROWS.map((row) => (
              <Skeleton key={row} shape="row" />
            ))}
          </View>
        </Frame>
      );
    case 'error':
      return (
        <Frame onClose={leave}>
          <View style={STATE}>
            {shown.code === 'not_found' ? (
              <EmptyState
                kind="empty"
                art={art}
                title={t('office:notFound.title')}
                action={{
                  label: t('profile:empty.explore'),
                  href: '/explore',
                  testID: 'run.not-found-explore',
                }}
                testID="run.not-found"
              />
            ) : (
              <EmptyState
                kind="error"
                art={art}
                title={t('common:states.errorTitle')}
                body={errorSentence(shown.code, t)}
                action={{
                  label: t('common:ui.retry'),
                  onPress: shown.onRetry,
                  testID: 'run.retry',
                }}
                testID="run.error"
              />
            )}
          </View>
        </Frame>
      );
    case 'offline':
      return (
        <Frame onClose={leave}>
          <View style={STATE}>
            <EmptyState
              kind="error"
              art={art}
              title={t('common:states.offlineTitle')}
              body={t('common:states.offlineBody')}
              action={{ label: t('common:ui.retry'), onPress: shown.onRetry, testID: 'run.retry' }}
              testID="run.offline"
            />
          </View>
        </Frame>
      );
    case 'ready': {
      const { stale, data } = shown.vm;
      const { CalendarBlock, FiledSurveyDialog, NotRunning, RunPlanContent, calendarIsAside } =
        shown.parts;
      const close = (): void => {
        // The app's own sheet stands over the page it was opened from, and goes back to it.
        if (inSheet && drawsRouteSheet()) goBack(data.officeHref);
        else dismissTo(data.officeHref);
      };
      if (data.kind === 'notRunning') {
        return (
          <Frame onClose={close} offline={stale}>
            <View style={STATE}>
              <NotRunning data={data} t={t} />
            </View>
          </Frame>
        );
      }
      // At the widest size the calendar stands beside the steps, alone in the right column.
      // A run for an ended government has no dates and no filing to ask about (D-1111).
      const over = sentOrNull(data.declaration.office.endedOn) !== null;
      const beside = !over && calendarIsAside(breakpoint) && data.calendar.events.length > 0;
      return (
        <Frame
          onClose={close}
          offline={stale}
          {...(beside ? { aside: <CalendarBlock data={data} t={t} ctx={ctx} /> } : {})}
        >
          <RunPlanContent data={data} stale={stale} inSheet={inSheet} breakpoint={breakpoint} />
          {/* The filing question, over the plan and after the plan's own dialogs. */}
          {over || data.filedSurvey === null ? null : (
            <FiledSurveyDialog open={data.filedSurvey.open} onAnswer={data.filedSurvey.onAnswer} />
          )}
        </Frame>
      );
    }
    default:
      return assertNever(shown);
  }
}

/** The run plan in every state of its view-model, all of them one visit. */
export function RunPlanScreenView({ vm }: { vm: RunPlanViewModel }): JSX.Element {
  const { breakpoint } = useBreakpoint();
  const focused = useScreenFocused();
  return (
    <ScreenVisit>
      <RunPlanStates vm={vm} />
      {/* iOS lays the sheet over the whole app, with the hosts of the toast and of the question before
          a run, so the sheet draws its own. */}
      {breakpoint === 'compact' && !drawsRouteSheet() ? (
        <>
          <ToastOutlet place="window" active={focused} />
          <RunHost inPlanSheet={true} />
        </>
      ) : null}
    </ScreenVisit>
  );
}

export function RunPlanScreen({ slug }: { slug: string }): JSX.Element {
  const { t } = useRunPresent();
  const vm = useRunPlanViewModel(slug);
  // Closing the plan gives the focus back to what opened it.
  useFocusBackOnLeave();
  return (
    <>
      <head.Title>{t('common:documentTitle', { title: t('run:title') })}</head.Title>
      <RunPlanScreenView vm={vm} />
    </>
  );
}
