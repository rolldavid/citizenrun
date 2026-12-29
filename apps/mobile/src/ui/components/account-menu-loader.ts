import { onDemand } from '@/lib/on-demand';

// The menu loads once the rail has been drawn and the page is quiet, or at the press: what draws a
// popover and a sheet stays off every route's first load.
export const menuCode = onDemand(() => import('./menu'));
