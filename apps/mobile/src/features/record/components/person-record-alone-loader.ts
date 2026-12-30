import { onDemand } from '@/lib/on-demand';

/** Loads the person's Record on a screen of its own, for a page that cannot hold it (D-448). */
export const { useParts: useRecordAlone } = onDemand(() => import('./person-record-alone'));
