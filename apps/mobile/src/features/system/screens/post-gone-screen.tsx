import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import { head } from '@/platform/head';
import { EmptyState } from '@/ui/components/empty-state';
import { Screen } from '@/ui/components/screen';

/**
 * The page of every post's address (D-1175). It asks nobody about the post, so it says the same of one
 * that was there, one that was taken away and one that never was.
 */
export function PostGoneScreen(): JSX.Element {
  const { t } = useTranslation(['post', 'system']);
  return (
    <>
      <head.Title>{t('post:notFound.title')}</head.Title>
      <Screen width="center" appBar={null} testID="system.post-gone">
        <EmptyState
          kind="empty"
          art="chair"
          headingLevel={1}
          title={t('post:notFound.title')}
          action={{
            label: t('system:notFound.action'),
            href: '/explore',
            variant: 'primary',
            testID: 'system.post-gone-explore',
          }}
        />
      </Screen>
    </>
  );
}
