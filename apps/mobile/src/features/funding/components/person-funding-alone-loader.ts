import { onDemand } from '@/lib/on-demand';

/** Loads the person's Funding on a screen of its own, for an address that needs one (D-448). */
export const { useParts: useFundingAlone } = onDemand(() => import('./person-funding-alone'));
