import { SOURCE_CREDITS } from '@citizenrun/shared';

import { publicPageUrl } from '@/lib/navigation';
import { links } from '@/platform/links';
import { session } from '@/platform/session';

import type { SettingsAboutViewModel } from './settings-about.types';

function onOpen(url: string): void {
  void links.openExternal(url);
}

/** SCR-settings-about: no request. */
export function useSettingsAboutViewModel(): SettingsAboutViewModel {
  return {
    appVersion: session.client.appVersion,
    sources: SOURCE_CREDITS,
    links: [
      { id: 'privacy', url: publicPageUrl('/privacy') },
      { id: 'terms', url: publicPageUrl('/terms') },
      { id: 'contentPolicy', url: publicPageUrl('/content-policy') },
    ],
    onOpen,
  };
}
