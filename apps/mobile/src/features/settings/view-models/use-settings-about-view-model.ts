import { SOURCE_CREDITS } from '@citizenrun/shared';

import { publicPageUrl } from '@/lib/navigation';
import { links } from '@/platform/links';
import { session } from '@/platform/session';

import { useCorrectionsProbe } from '../data/corrections-probe';

import { aboutLinks } from './settings-about.build';
import type { SettingsAboutViewModel } from './settings-about.types';

function onOpen(url: string): void {
  void links.openExternal(url);
}

/** SCR-settings-about: one request, the probe of the method pages. */
export function useSettingsAboutViewModel(): SettingsAboutViewModel {
  const probe = useCorrectionsProbe();
  return {
    appVersion: session.client.appVersion,
    sources: SOURCE_CREDITS,
    links: aboutLinks(
      [
        { id: 'privacy', url: publicPageUrl('/privacy') },
        { id: 'terms', url: publicPageUrl('/terms') },
        { id: 'contentPolicy', url: publicPageUrl('/content-policy') },
      ],
      probe.status,
    ),
    onOpen,
  };
}
