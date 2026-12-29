import { onDemand } from '@/lib/on-demand';

/** Loads the panel of every topic with the press that opens it, so Explore's first load is without it. */
export const { load: loadAllTopics, useParts: useAllTopics } = onDemand(
  () => import('./all-topics'),
);
