import { sealedFixtures } from '@/features/sealed/fixtures';

import type { SettingsPrivateChatsViewModel } from '../settings-private-chats.types';

/** Every state of the page, by name. */
export const PRIVATE_CHATS_PAGES: Readonly<Record<string, SettingsPrivateChatsViewModel>> =
  sealedFixtures.pages;
