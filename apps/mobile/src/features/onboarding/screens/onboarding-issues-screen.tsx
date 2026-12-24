import { assertNever } from '@citizenrun/shared';
import { useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { AuthScreen } from '@/features/auth';
import type { AuthAction, AuthNotice } from '@/features/auth';
import { errorText } from '@/features/onboarding/components/error-text';
import { issueLimitText } from '@/features/onboarding/components/issue-limit-text';
import { IssuesControl } from '@/features/onboarding/components/issues-control';
import { IssuesSkeleton } from '@/features/onboarding/components/issues-skeleton';
import { STEP_NAMESPACES } from '@/features/onboarding/components/step-translation';
import type {
  OnboardingIssuesData,
  OnboardingIssuesViewModel,
} from '@/features/onboarding/view-models/issues.types';
import { useIssueSelection } from '@/features/onboarding/view-models/use-issue-selection';
import { useOnboardingIssuesViewModel } from '@/features/onboarding/view-models/use-onboarding-issues-view-model';
import { head } from '@/platform/head';
import { Button } from '@/ui/components/button';
import { EmptyState } from '@/ui/components/empty-state';
import { Text } from '@/ui/components/text';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { rule, space } from '@/ui/tokens';

/** How many issues stand on the step before "Show all". */
export const FIRST_ISSUES = 12;
const ACTION_ID = 'onboarding.issues-continue';

// A quiet button keeps its words inside its own padding; it moves out by that much, so they stand on
// the grid's edge.
const MORE: ViewStyle = {
  alignItems: 'flex-start',
  marginTop: space.x2,
  marginLeft: -(space.x2 + rule.hairline),
};
const LIMIT: ViewStyle = { marginTop: space.x3 };

/**
 * SCR-onboarding-issues: step 4 of sign-up. Pick the issues the feed is ranked by: twelve at first,
 * then all of them, with the count of the picks in the button that takes them on.
 */
export function OnboardingIssuesScreenView({ vm }: { vm: OnboardingIssuesViewModel }): JSX.Element {
  const { t } = useTranslation(STEP_NAMESPACES);
  const columns = useBreakpoint().breakpoint === 'compact' ? 2 : 3;
  const { selection, limitHit, onToggle, onToggleStar, onLimit, picks } = useIssueSelection(
    vm.status === 'ready' ? vm.data : null,
  );
  const [all, setAll] = useState(false);
  const title = t('onboarding:issues.title');

  const readyAction = (data: OnboardingIssuesData): AuthAction => {
    const enough = selection.picked.length >= data.limits.min;
    return {
      label: enough
        ? t('onboarding:issues.continueWith', { picked: selection.picked.length })
        : t('onboarding:issues.needMore'),
      onPress: () => {
        data.onContinue(picks());
      },
      disabled: !enough,
      busy: data.submit.status === 'sending',
      testID: ACTION_ID,
    };
  };

  const controlOf = (): JSX.Element => {
    switch (vm.status) {
      case 'loading':
        return <IssuesSkeleton columns={columns} rows={FIRST_ISSUES / columns} />;
      case 'ready': {
        const { data } = vm;
        // A pick saved before is never out of sight.
        const unseen = data.issues
          .slice(FIRST_ISSUES)
          .some((issue) => data.initial.some((pick) => pick.issueId === issue.id));
        const whole = all || unseen || data.issues.length <= FIRST_ISSUES;
        return (
          <View>
            <IssuesControl
              issues={whole ? data.issues : data.issues.slice(0, FIRST_ISSUES)}
              label={title}
              picked={selection.picked}
              starred={selection.starred}
              limits={data.limits}
              onToggle={onToggle}
              onToggleStar={onToggleStar}
              onLimit={onLimit}
              columns={columns}
              // The button that showed them is gone, so the focus goes on to the first of the rest.
              focusedId={all ? (data.issues[FIRST_ISSUES]?.id ?? null) : null}
              more={
                whole ? null : (
                  <View style={MORE}>
                    <Button
                      variant="quiet"
                      label={t('onboarding:issues.showAll', { total: data.issues.length })}
                      onPress={() => {
                        setAll(true);
                      }}
                      testID="onboarding.issues-show-all"
                    />
                  </View>
                )
              }
              testID="onboarding.issue"
            />
            <View accessibilityLiveRegion="polite" aria-live="polite">
              {limitHit === null ? null : (
                <View style={LIMIT}>
                  <Text role="caption">{issueLimitText(limitHit, t)}</Text>
                </View>
              )}
            </View>
          </View>
        );
      }
      case 'error':
      case 'offline':
        // The step's heading stays the screen's heading.
        return (
          <EmptyState
            kind={vm.status === 'error' ? 'error' : 'empty'}
            art="chair"
            headingLevel={2}
            title={t(
              vm.status === 'error' ? 'common:states.errorTitle' : 'common:states.offlineTitle',
            )}
            body={vm.status === 'error' ? errorText(vm.code, t) : t('common:states.offlineBody')}
            action={{
              label: t('common:ui.retry'),
              onPress: vm.onRetry,
              testID: 'onboarding.issues-retry',
            }}
          />
        );
      default:
        return assertNever(vm);
    }
  };

  const actionOf = (): AuthAction | null => {
    switch (vm.status) {
      case 'loading':
        return { label: t('common:ui.loading'), disabled: true, testID: ACTION_ID };
      case 'ready':
        return readyAction(vm.data);
      case 'error':
      case 'offline':
        return null;
      default:
        return assertNever(vm);
    }
  };
  const errorCode = vm.status === 'ready' ? vm.data.submit.errorCode : null;
  const notice: AuthNotice | null = errorCode === null ? null : { text: errorText(errorCode, t) };

  return (
    <AuthScreen
      step={4}
      // The way back comes with the issues.
      onBack={vm.status === 'ready' ? vm.data.onBack : null}
      title={title}
      body={t('onboarding:issues.body')}
      offline={vm.status === 'ready' && vm.stale}
      notice={notice}
      action={actionOf()}
      width="wide"
      testID="onboarding.issues"
    >
      {controlOf()}
    </AuthScreen>
  );
}

export function OnboardingIssuesScreen(): JSX.Element {
  const { t } = useTranslation(['common', 'onboarding']);
  const vm = useOnboardingIssuesViewModel();
  return (
    <>
      <head.Title>{t('common:documentTitle', { title: t('onboarding:issues.title') })}</head.Title>
      <OnboardingIssuesScreenView vm={vm} />
    </>
  );
}
