import { links } from '@/platform/links';

/** Whether the page still shows the view the server drew of it, so nothing under it needs to come in. */
export const isUnderServerView = (): boolean => links.hasPublicHero();
