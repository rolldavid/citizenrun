import type { UserProfile } from '@citizenrun/shared';

// SCR-settings-privacy

/** Whether the help switch is drawn: the viewer owns a claimed profile or has a public declaration. */
export function showAcceptsHelpFor(profile: UserProfile | null): boolean {
  // running holds only public, open, unhidden declarations within their window.
  if (profile === null) return false;
  return profile.claimedPerson !== null || profile.running.length > 0;
}
