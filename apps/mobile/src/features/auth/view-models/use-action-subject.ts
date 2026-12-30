import { illustrationFor } from '@citizenrun/cards';
import { officePlace } from '@citizenrun/shared';
import type { OfficeDetail, PersonDetail, UserProfile } from '@citizenrun/shared';
import { useGetOffice, useGetPerson, useGetUser } from '@citizenrun/shared/api';
import { useMemo } from 'react';

import type { PendingAction } from '@/lib/pending-action';
import type { SignUpSubject } from '@/lib/view-models/sign-up.types';

/** What the page a person has just left already holds is enough: nothing here reads it again. */
const AS_IT_WAS = { staleTime: Infinity, retry: false } as const;

/**
 * What a kept press is about, by name. The device keeps the press without one, so the name comes from
 * the page behind it, or from one public read where the app was opened anew. `settled` is false while
 * that read runs. A post has no name to show.
 */
export function useActionSubject(action: PendingAction | null): {
  subject: SignUpSubject | null;
  settled: boolean;
} {
  const isDiscuss = action?.kind === 'discuss_office';
  const officeSlug = action !== null && 'officeId' in action ? action.slug : null;
  const personSlug = action !== null && 'personId' in action ? action.slug : null;
  const handle = action !== null && 'handle' in action ? action.handle : null;
  const officeRead = useGetOffice<OfficeDetail, Error>(officeSlug ?? '', undefined, {
    query: { ...AS_IT_WAS, enabled: officeSlug !== null },
  });
  const personRead = useGetPerson<PersonDetail, Error>(personSlug ?? '', {
    query: { ...AS_IT_WAS, enabled: personSlug !== null },
  });
  const userRead = useGetUser<UserProfile, Error>(handle ?? '', {
    query: { ...AS_IT_WAS, enabled: handle !== null },
  });
  const office = officeRead.data;
  const person = personRead.data;
  const user = userRead.data;

  const subject = useMemo<SignUpSubject | null>(() => {
    if (officeSlug !== null) {
      return office === undefined
        ? null
        : {
            kind: 'office',
            title: office.title,
            detail: isDiscuss ? officePlace(office.jurisdiction.name, office.state) : null,
            illustration: illustrationFor(office.officeTypeId),
          };
    }
    if (personSlug !== null) {
      return person === undefined
        ? null
        : { kind: 'person', title: person.name, detail: null, image: person.photo };
    }
    return handle === null
      ? null
      : {
          kind: 'person',
          title: user?.name ?? `@${handle}`,
          detail: null,
          image: user?.avatar ?? null,
        };
  }, [officeSlug, office, isDiscuss, personSlug, person, handle, user]);

  return {
    subject,
    // A read that is not asked for never loads.
    settled: !officeRead.isLoading && !personRead.isLoading && !userRead.isLoading,
  };
}
