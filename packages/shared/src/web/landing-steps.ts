import type { LandingOpen } from '../schemas/explore.ts';

export type LandingStepId = 'explore' | 'offices' | 'campaigns' | 'chats' | 'activity';

/** The steps of the landing in their order, without those whose feature is closed (D-1187). */
export function landingSteps(open: LandingOpen): readonly LandingStepId[] {
  const steps: LandingStepId[] = ['explore', 'offices', 'campaigns'];
  if (open.dms || open.rooms) steps.push('chats');
  if (open.activity) steps.push('activity');
  return steps;
}
