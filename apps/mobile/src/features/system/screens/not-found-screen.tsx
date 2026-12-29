import { movedPath } from '@citizenrun/shared';
import { usePathname } from 'expo-router';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import { head } from '@/platform/head';
import { EmptyState } from '@/ui/components/empty-state';
import { Screen } from '@/ui/components/screen';

/** SCR-not-found: the content of every path no route matches. Its one step leads to Explore. */
export function NotFoundScreenView(): JSX.Element {
  const { t } = useTranslation(['system']);
  return (
    <Screen width="center" appBar={null} testID="system.not-found">
      <EmptyState
        kind="empty"
        art="chair"
        headingLevel={1}
        title={t('system:notFound.title')}
        body={t('system:notFound.body')}
        action={{
          label: t('system:notFound.action'),
          href: '/explore',
          variant: 'primary',
          testID: 'system.not-found-explore',
        }}
      />
    </Screen>
  );
}

/** The page of an address that has none. One that has moved is led on by the guard: nothing is drawn. */
export function NotFoundScreen(): JSX.Element | null {
  const { t } = useTranslation(['common']);
  const moved = movedPath(usePathname()) !== null;
  if (moved) return null;
  return (
    <>
      <head.Title>{t('common:notFound.title')}</head.Title>
      <NotFoundScreenView />
    </>
  );
}
