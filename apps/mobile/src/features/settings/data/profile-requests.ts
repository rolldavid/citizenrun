import type { Me } from '@citizenrun/shared';
import { setHandle, updateMe } from '@citizenrun/shared/api';

import { attempt } from '@/lib/view-models/query';
import type { Outcome } from '@/lib/view-models/query';

// E-ME-02: an absent key is unchanged, null clears it
export function updateProfile(body: {
  name?: string | null;
  bio?: string | null;
  link?: string | null;
  avatarUploadKey?: string | null;
}): Promise<Outcome<Me>> {
  return attempt(() => updateMe(body));
}

// E-ME-02 with the tag policy alone (R-132)
export function updateTagPolicy(tagPolicy: Me['tagPolicy']): Promise<Outcome<Me>> {
  return attempt(() => updateMe({ tagPolicy }));
}

// E-ME-02 with the personalization switch alone (INV-20)
export function updatePersonalize(personalize: boolean): Promise<Outcome<Me>> {
  return attempt(() => updateMe({ personalize }));
}

// E-ME-02 with who can message me alone
export function updateDmPolicy(dmPolicy: Me['dmPolicy']): Promise<Outcome<Me>> {
  return attempt(() => updateMe({ dmPolicy }));
}

// E-ME-02 with the help switch alone
export function updateAcceptsHelp(acceptsHelp: boolean): Promise<Outcome<Me>> {
  return attempt(() => updateMe({ acceptsHelp }));
}

// E-ME-08
export function changeHandle(handle: string): Promise<Outcome<Me>> {
  return attempt(() => setHandle({ handle }));
}
