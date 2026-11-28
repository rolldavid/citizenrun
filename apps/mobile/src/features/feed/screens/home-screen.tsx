import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import type { HomeOfficesViewModel } from '@/features/feed/view-models/home.types';
import { useHomeViewModel } from '@/features/feed/view-models/use-home-view-model';
import { head } from '@/platform/head';
import { Screen } from '@/ui/components/screen';
import { Skeleton } from '@/ui/components/skeleton';

const HOME_NAMESPACES = ['feed', 'common'] as const;

/** SCR-home: the offices of the viewer's districts. A scaffold until the screen is drawn. */
export function HomeScreenView(_props: { vm: HomeOfficesViewModel }): JSX.Element {
  return (
    <Screen width="feed" testID="feed.home">
      <Skeleton shape="row" />
      <Skeleton shape="row" />
      <Skeleton shape="row" />
    </Screen>
  );
}

export function HomeScreen(): JSX.Element {
  const { t } = useTranslation(HOME_NAMESPACES);
  const vm = useHomeViewModel();
  return (
    <>
      <head.Title>{t('common:documentTitle', { title: t('feed:documentTitle') })}</head.Title>
      <HomeScreenView vm={vm} />
    </>
  );
}
