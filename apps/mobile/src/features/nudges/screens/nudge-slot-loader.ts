import { onDemand } from '@/lib/on-demand';

/** The slot with all it draws: the nudge, and the popover its button opens on a computer. */
export const nudgeSlotCode = onDemand(() => import('./nudge-slot'));
