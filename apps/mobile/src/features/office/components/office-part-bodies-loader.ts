import { onDemand } from '@/lib/on-demand';

/**
 * What stands behind the section links. All of them are closed when the page opens, so it comes once
 * the page stands and is quiet, or with a press that is sooner. An address that names a part has it
 * come with the page.
 */
export const partBodies = onDemand(() => import('./office-part-bodies'));
