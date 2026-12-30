import { isNudgeAsked } from '../data/registry';

import { useVisitValue } from './use-visit-value';

/** Whether an action has asked for this nudge and no slot has shown it yet. */
export function useNudgeAsked(id: Parameters<typeof isNudgeAsked>[0]): boolean {
  return useVisitValue(() => isNudgeAsked(id));
}
