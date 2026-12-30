import type { UserProfile } from '@citizenrun/shared';

import type { SignUpSubject } from '@/lib/view-models/sign-up.types';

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
