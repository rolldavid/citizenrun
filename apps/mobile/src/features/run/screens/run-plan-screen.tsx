import { assertNever } from '@citizenrun/shared';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import type { RunPlanViewModel } from '@/features/run/view-models/run-plan.types';
import { useRunPlanViewModel } from '@/features/run/view-models/use-run-plan-view-model';
import { head } from '@/platform/head';
import { Screen } from '@/ui/components/screen';
import { Skeleton } from '@/ui/components/skeleton';

// SCR-office-slug-run
export function RunPlanScreenView({ vm }: { vm: RunPlanViewModel }): JSX.Element {
  const { t } = useTranslation(['run', 'common']);
  switch (vm.status) {
    case 'loading':
    case 'error':
    case 'offline':
    case 'ready':
      return (
        <Screen
          width="page"
          testID="run.sheet"
          appBar={{ variant: 'screen', title: t('run:title'), onBack: null }}
        >
          <Skeleton shape="row" />
          <Skeleton shape="row" />
          <Skeleton shape="row" />
        </Screen>
      );
    default:
      return assertNever(vm);
  }
}

export function RunPlanScreen({ slug }: { slug: string }): JSX.Element {
  const { t } = useTranslation(['run', 'common']);
  const vm = useRunPlanViewModel(slug);
  return (
    <>
      <head.Title>{t('common:documentTitle', { title: t('run:title') })}</head.Title>
      <RunPlanScreenView vm={vm} />
    </>
  );
}
