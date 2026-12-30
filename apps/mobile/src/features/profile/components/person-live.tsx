import type { JSX, ReactElement } from 'react';

import type { PersonFirst } from '@/features/profile/view-models/use-person-first';
import { PersonStates } from '@/features/profile/screens/person-screen-view';
import { opensOnPage } from '@/features/profile/view-models/person-parts';
import type { PersonSection } from '@/features/profile/view-models/person-parts';
import { usePersonViewModel } from '@/features/profile/view-models/use-person-view-model';
import type { DiscussSlot } from '@/lib/discuss-slot';
import { head } from '@/platform/head';

import { usePersonPage } from './person-page-loader';
import { usePersonT } from './use-person-t';

/** What an address of the page opens, and what is drawn in its place where it cannot. */
export type PersonAddress = {
  section: PersonSection;
  /** The section on a screen of its own: for a page that asks for help for the person (D-948). */
  alone: ReactElement;
};

/**
 * The person's page with all it reads and does, once its code is here. A page whose person has no
 * such part on it as the address names draws the section alone.
 */
export function PersonLive({
  slug,
  first,
  address,
  discuss,
}: {
  slug: string;
  first: PersonFirst;
  address: PersonAddress | null;
  discuss: DiscussSlot | null;
}): JSX.Element {
  const t = usePersonT();
  const vm = usePersonViewModel(slug, first);
  const { parts } = usePersonPage();
  if (address !== null && vm.status === 'ready' && !opensOnPage(vm.data, address.section)) {
    return address.alone;
  }
  return (
    <>
      {/* One title a status: the title of the person's public page once the page is drawn. */}
      {vm.status === 'ready' && parts !== null ? (
        <parts.PersonDocumentTitle person={vm.data.person} />
      ) : (
        <head.Title>
          {t('common:documentTitle', { title: t('profile:person.documentTitle') })}
        </head.Title>
      )}
      <PersonStates vm={vm} section={address?.section ?? null} discuss={discuss} />
    </>
  );
}
