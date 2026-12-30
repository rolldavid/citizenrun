import type { JSX } from 'react';

import { goBack } from '@/lib/navigation';
import type { PartsLoad } from '@/lib/on-demand';
import { EmptyState } from '@/ui/components/empty-state';
import { Screen } from '@/ui/components/screen';
import { Skeleton } from '@/ui/components/skeleton';

import { PERSON_TEST_IDS } from './person-test-ids';
import { usePersonT } from './use-person-t';

function leave(): void {
  goBack('/');
}

/**
 * A person's votes or money on a screen of its own, whose code loads only when an address draws it:
 * most addresses open the part on the person's page and never need it (D-448). Until it is here the
 * screen keeps its frame, and where it cannot be fetched it says so and offers another try.
 */
export function SectionAlone<P>({
  load: { parts, failed, retry },
  children,
}: {
  load: PartsLoad<P>;
  children: (parts: P) => JSX.Element;
}): JSX.Element {
  const t = usePersonT();
  if (parts !== null) {
    return children(parts);
  }
  return (
    <Screen
      width="page"
      appBar={{ variant: 'screen', title: null, onBack: leave }}
      testID={PERSON_TEST_IDS.alone}
    >
      {failed ? (
        <EmptyState
          kind="error"
          art="chair"
          headingLevel={1}
          title={t('common:states.errorTitle')}
          body={t('errors:generic')}
          action={{
            label: t('common:ui.retry'),
            onPress: retry,
            testID: PERSON_TEST_IDS.retry,
          }}
        />
      ) : (
        <Skeleton shape="row" />
      )}
    </Screen>
  );
}
