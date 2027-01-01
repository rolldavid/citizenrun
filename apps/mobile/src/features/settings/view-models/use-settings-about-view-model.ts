import { SOURCE_CREDITS } from '@citizenrun/shared';

import { session } from '@/platform/session';

import { useCorrectionsProbe } from '../data/corrections-probe';

import { DOCUMENT_ORDER, documentUrl, openDocument } from './document-links';
import { aboutLinks } from './settings-about.build';
import type { SettingsAboutViewModel } from './settings-about.types';

/** SCR-settings-about: the nine server pages (L-legal-docs) and the notices, then the method pages once their probe answers. */
export function useSettingsAboutViewModel(): SettingsAboutViewModel {
  const probe = useCorrectionsProbe();
  // Absolute on phones, '' on the web; read here, never at module scope (PM-session).
  const origin = session.apiOrigin;
  return {
    appVersion: session.client.appVersion,
    sources: SOURCE_CREDITS,
    links: aboutLinks(
      DOCUMENT_ORDER.map((id) => ({ id, url: documentUrl(id, origin) })),
      probe.status,
    ),
    onOpen: openDocument,
  };
}
