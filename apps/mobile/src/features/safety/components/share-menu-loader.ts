import { onDemand } from '@/lib/on-demand';

// The menu loads once the page that offers it stands and is quiet, or with the press: what draws a
// popover and a sheet stays off every route's first load.
export const shareMenuCode = onDemand(() => import('./share-menu-rows'));
