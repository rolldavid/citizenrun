import type { LandingOpen, LandingStepId } from './landing.types';

/** The steps of the page in their order, without those whose feature is closed. */
export function landingSteps(open: LandingOpen): readonly LandingStepId[] {
  const steps: LandingStepId[] = ['explore', 'offices', 'campaigns'];
  if (open.chats) steps.push('chats');
  if (open.activity) steps.push('activity');
  return steps;
}
