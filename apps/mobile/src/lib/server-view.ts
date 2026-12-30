import { links } from '@/platform/links';

/** Whether the page still shows the view the server drew of it, so nothing under it needs to come in. */
export const isUnderServerView = (): boolean => links.hasPublicHero();

/** Whether what stands round the page is here too: on a wide window the side navigation the view drew. */
export { useWindowReady } from '@/platform/links/window-ready';

/** On the web, the landing's card in the server's view, until the app draws its own. */
export { ShownCard } from '@/platform/first-view/shown-card';

/** On the web, the picture the server's view shows already, for the part that draws it next. */
export { ShownPicture } from '@/platform/first-view/shown-picture';
