import { assertNever } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { useRef } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { TextInstance, ViewStyle } from 'react-native';

import { errorText } from '@/features/onboarding/components/error-text';
import { IssuesControl } from '@/features/onboarding/components/issues-control';
import { IssuesSkeleton } from '@/features/onboarding/components/issues-skeleton';
import { StepFooter } from '@/features/onboarding/components/step-footer';
import { issueLimitText } from '@/features/onboarding/components/issue-limit-text';
import type { StepFooterProps } from '@/features/onboarding/components/step-footer';
import { STEP_NAMESPACES } from '@/features/onboarding/components/step-translation';
import { useTight } from '@/features/onboarding/components/use-tight';
import type { OnboardingIssuesData } from '@/features/onboarding/view-models/issues.types';
import { useIssueSelection } from '@/features/onboarding/view-models/use-issue-selection';
import type { ViewState } from '@/lib/view-state';
import { EmptyState } from '@/ui/components/empty-state';
import { Screen } from '@/ui/components/screen';
import type { StickyFooterProps } from '@/ui/components/sticky-footer';
import { Text } from '@/ui/components/text';
import { useFocusOnMount } from '@/ui/focus';
import type { AppBarProps } from '@/ui/shells/app-bar';
import { space } from '@/ui/tokens';

/** The issues step's view-model: sign-up's, and the settings screen's, whose save can end in 'saved'. */
export type IssuesStepVm = ViewState<
  Omit<OnboardingIssuesData, 'submit'> & {
    submit: { status: 'idle' | 'sending' | 'saved'; errorCode: ErrorCode | null };
  }
>;

export type IssuesStepViewProps = {
  vm: IssuesStepVm;
  appBar: AppBarProps;
  /** The level 1 heading; null where the app bar's title is the heading. */
  heading: string | null;
  /** The grid's accessible name: the text of the screen's heading. */
  groupLabel: string;
  helper: string;
  primaryLabel: string;
  /** Whether the footer says the picks can be changed later. */
  showChangeLater: boolean;
  testIDs: { screen: string; primary: string; grid: string };
  /**
   * Draws the step in a frame of the caller's in place of its own screen: what it shows, the foot
   * that hands the picks over, and whether they differ from the saved ones.
   */
  frame?: (parts: {
    content: JSX.Element;
    foot: StepFooterProps | null;
    changed: boolean;
  }) => JSX.Element;
};

type IssuesStepData = Extract<IssuesStepVm, { status: 'ready' }>['data'];

const CONTENT: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x6 };
const HELPER: ViewStyle = { marginTop: space.x2 };
const CONTROL: ViewStyle = { marginTop: space.x6 };

/**
 * The issue picker under an app bar, as the settings screen draws it: pick issues within the limits of
 * the view-model and star up to 3. The picks are the screen's own until the
 * footer's button hands them over, in the list's order.
 */
export function IssuesStepView({
  vm,
  appBar,
  heading,
  groupLabel,
  helper,
  primaryLabel,
  showChangeLater,
  testIDs,
  frame,
}: IssuesStepViewProps): JSX.Element {
  const { t } = useTranslation(STEP_NAMESPACES);
  const tight = useTight();
  const headingRef = useRef<TextInstance>(null);
  // A screen reader announces the step by its heading.
  useFocusOnMount(headingRef);
  const { selection, limitHit, onToggle, onToggleStar, onLimit, picks } = useIssueSelection(
    vm.status === 'ready' ? vm.data : null,
    frame !== undefined,
  );

  const countLine = t('onboarding:issues.count', {
    picked: selection.picked.length,
    starred: selection.starred.length,
  });
  const info = (line: string): NonNullable<StickyFooterProps['info']> =>
    showChangeLater ? { line, helper: t('onboarding:issues.changeLater') } : { line };

  const readyPrimary = (data: IssuesStepData, stale: boolean): StickyFooterProps['primary'] => {
    if (stale) {
      return {
        label: t('common:states.offlineAction'),
        disabled: true,
        testID: testIDs.primary,
      };
    }
    if (selection.picked.length < data.limits.min) {
      return { label: t('onboarding:issues.needMore'), disabled: true, testID: testIDs.primary };
    }
    return {
      label: primaryLabel,
      onPress: () => {
        data.onContinue(picks());
      },
      busy: data.submit.status === 'sending',
      testID: testIDs.primary,
    };
  };

  const footerOf = (): StepFooterProps | null => {
    switch (vm.status) {
      case 'loading':
        return {
          notice: null,
          footer: {
            info: info(countLine),
            primary: { label: t('common:ui.loading'), disabled: true, testID: testIDs.primary },
          },
        };
      case 'ready': {
        const { errorCode } = vm.data.submit;
        const primary = readyPrimary(vm.data, vm.stale);
        return {
          notice: errorCode === null ? null : { text: errorText(errorCode, t) },
          footer: {
            info: info(limitHit === null ? countLine : issueLimitText(limitHit, t)),
            ...(primary === undefined ? {} : { primary }),
          },
        };
      }
      case 'error':
      case 'offline':
        return null;
      default:
        return assertNever(vm);
    }
  };

  const controlOf = (): JSX.Element => {
    switch (vm.status) {
      case 'loading':
        return <IssuesSkeleton />;
      case 'ready': {
        const { data } = vm;
        return (
          <IssuesControl
            issues={data.issues}
            label={groupLabel}
            picked={selection.picked}
            starred={selection.starred}
            limits={data.limits}
            onToggle={onToggle}
            onToggleStar={onToggleStar}
            onLimit={onLimit}
            testID={testIDs.grid}
          />
        );
      }
      case 'error':
        // The step's heading stays the screen's heading.
        return (
          <EmptyState
            kind="error"
            art="chair"
            headingLevel={2}
            title={t('common:states.errorTitle')}
            body={errorText(vm.code, t)}
            action={{
              label: t('common:ui.retry'),
              onPress: vm.onRetry,
              testID: `${testIDs.screen}-retry`,
            }}
          />
        );
      case 'offline':
        return (
          <EmptyState
            art="chair"
            headingLevel={2}
            title={t('common:states.offlineTitle')}
            body={t('common:states.offlineBody')}
            action={{
              label: t('common:ui.retry'),
              onPress: vm.onRetry,
              testID: `${testIDs.screen}-retry`,
            }}
          />
        );
      default:
        return assertNever(vm);
    }
  };

  const failed = vm.status === 'error' || vm.status === 'offline';
  const foot = footerOf();

  const content = (
    <>
      {heading === null ? null : (
        <Text ref={headingRef} role={tight ? 'title' : 'display'} heading={1}>
          {heading}
        </Text>
      )}
      {/* Under another screen's title a load that failed stands alone, as that screen's other
          states do: the line that says how many to pick is left out. The step keeps its heading
          and its line. */}
      {failed && heading === null ? null : (
        <View style={heading === null ? null : HELPER}>
          <Text role="body" tone="secondary">
            {helper}
          </Text>
        </View>
      )}
      {/* An empty state brings its own room above it. */}
      <View style={failed ? null : CONTROL}>{controlOf()}</View>
    </>
  );
  if (frame !== undefined) {
    const saved = vm.status === 'ready' ? vm.data.initial : [];
    const changed =
      vm.status === 'ready' &&
      (saved.length !== selection.picked.length ||
        saved.some(
          (pick) =>
            !selection.picked.includes(pick.issueId) ||
            selection.starred.includes(pick.issueId) !== pick.starred,
        ));
    return frame({ content, foot, changed });
  }

  return (
    <Screen
      width="column"
      appBar={appBar}
      offline={vm.status === 'ready' && vm.stale}
      footer={foot === null ? null : <StepFooter {...foot} />}
      testID={testIDs.screen}
    >
      <View style={CONTENT}>{content}</View>
    </Screen>
  );
}
