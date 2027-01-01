import type { PlacesReady } from '@/features/sealed';
import type { ViewState } from '@/lib/view-state';

/** The page of private chats: where they are open, and the passkeys that open them. */
export type SettingsPrivateChatsViewModel = ViewState<PlacesReady>;
