import type { PersonDetail, UserProfile } from '@citizenrun/shared';

import { getI18n } from '@/lib/i18n';
import type { SignUpSubject } from '@/lib/view-models/sign-up.types';

import { currentRace } from './person.build';

/** What the sign-up prompt shows of an account a visitor wants to follow or to write to. */
export function userSubject(profile: UserProfile): SignUpSubject {
  const handle = `@${profile.handle}`;
  return {
    kind: 'person',
    title: profile.name ?? handle,
    detail: profile.name === null ? null : handle,
    image: profile.avatar === null ? null : { key: profile.avatar.key, url: profile.avatar.url },
  };
}

/** The same of a person from public records: the office their page names is the line under the name. */
export function personSubject(person: PersonDetail, now: Date): SignUpSubject {
  const office =
    currentRace(person, now)?.office ??
    person.seats.find((seat) => seat.current)?.office ??
    person.candidacies[0]?.office ??
    null;
  const image = person.photo ?? person.claimedBy?.avatar ?? null;
  return {
    kind: 'person',
    title: person.name,
    detail:
      office === null
        ? null
        : getI18n().t('profile:person.holds', {
            office: office.title,
            place: office.jurisdictionName,
          }),
    image: image === null ? null : { key: image.key, url: image.url },
  };
}
