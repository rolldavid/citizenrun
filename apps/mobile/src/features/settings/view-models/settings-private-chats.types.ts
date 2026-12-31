import type { DevicesReady } from '@/features/sealed';
import type { ViewState } from '@/lib/view-state';

/** The page of private chats: the devices they are on, and the way back when the phone changes. */
export type SettingsPrivateChatsViewModel = ViewState<DevicesReady>;
