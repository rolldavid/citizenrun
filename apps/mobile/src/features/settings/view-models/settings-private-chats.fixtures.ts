import { sealedFixtures } from '@/features/sealed/fixtures';

import type { SettingsPrivateChatsViewModel } from './settings-private-chats.types';

// Every state of the page; the private chats hold what it draws.

const { pages } = sealedFixtures;

export const places: SettingsPrivateChatsViewModel = pages.places;
export const placesPhone: SettingsPrivateChatsViewModel = pages.placesPhone;
export const placesOne: SettingsPrivateChatsViewModel = pages.placesOne;
export const placesFive: SettingsPrivateChatsViewModel = pages.placesFive;
export const placesUnsure: SettingsPrivateChatsViewModel = pages.placesUnsure;
export const placesWaiting: SettingsPrivateChatsViewModel = pages.placesWaiting;
export const placesRemoving: SettingsPrivateChatsViewModel = pages.placesRemoving;
export const placesRemovingPasskey: SettingsPrivateChatsViewModel = pages.placesRemovingPasskey;
export const placesRemovingBusy: SettingsPrivateChatsViewModel = pages.placesRemovingBusy;
export const placesRemovingFailed: SettingsPrivateChatsViewModel = pages.placesRemovingFailed;
export const placesLeaving: SettingsPrivateChatsViewModel = pages.placesLeaving;
export const placesLeavingFailed: SettingsPrivateChatsViewModel = pages.placesLeavingFailed;
export const placesLeavingNow: SettingsPrivateChatsViewModel = pages.placesLeavingNow;
export const placesLeavingHere: SettingsPrivateChatsViewModel = pages.placesLeavingHere;
export const placesLeavingHereBehind: SettingsPrivateChatsViewModel = pages.placesLeavingHereBehind;
export const placesLeavingBehind: SettingsPrivateChatsViewModel = pages.placesLeavingBehind;
export const placesLeavingUnkept: SettingsPrivateChatsViewModel = pages.placesLeavingUnkept;
export const placesLeavingUnsent: SettingsPrivateChatsViewModel = pages.placesLeavingUnsent;
export const placesLeavingLost: SettingsPrivateChatsViewModel = pages.placesLeavingLost;
export const placesLeavingUnkeptFailed: SettingsPrivateChatsViewModel =
  pages.placesLeavingUnkeptFailed;
export const scanCamera: SettingsPrivateChatsViewModel = pages.scanCamera;
export const scanAsking: SettingsPrivateChatsViewModel = pages.scanAsking;
export const scanBlocked: SettingsPrivateChatsViewModel = pages.scanBlocked;
export const scanNoCamera: SettingsPrivateChatsViewModel = pages.scanNoCamera;
export const scanOld: SettingsPrivateChatsViewModel = pages.scanOld;
export const scanOther: SettingsPrivateChatsViewModel = pages.scanOther;
export const scanFailed: SettingsPrivateChatsViewModel = pages.scanFailed;
export const scanQuestion: SettingsPrivateChatsViewModel = pages.scanQuestion;
export const scanQuestionBusy: SettingsPrivateChatsViewModel = pages.scanQuestionBusy;
export const scanDone: SettingsPrivateChatsViewModel = pages.scanDone;
export const placesLoading: SettingsPrivateChatsViewModel = pages.placesLoading;
export const placesError: SettingsPrivateChatsViewModel = pages.placesError;
export const placesOffline: SettingsPrivateChatsViewModel = pages.placesOffline;
export const placesStale: SettingsPrivateChatsViewModel = pages.placesStale;
