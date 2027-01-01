// The feature's fixtures, for the screen registry, other fixtures and tests only: no screen,
// view-model or other production module imports this file, so no fixture reaches a route's
// bundle (D-1053).
export * as settingsFixtures from './view-models/settings.fixtures';
export * as settingsProfileFixtures from './view-models/settings-profile.fixtures';
export * as settingsIssuesFixtures from './view-models/settings-issues.fixtures';
export * as settingsAccountFixtures from './view-models/settings-account.fixtures';
export * as settingsAppearanceFixtures from './view-models/settings-appearance.fixtures';
export * as settingsPrivacyFixtures from './view-models/settings-privacy.fixtures';
export * as settingsExportFixtures from './view-models/settings-export.fixtures';
export * as settingsDeleteAccountFixtures from './view-models/settings-delete-account.fixtures';
export * as settingsAboutFixtures from './view-models/settings-about.fixtures';
export * as settingsLocationFixtures from './view-models/settings-location.fixtures';
export * as settingsNotificationsFixtures from './view-models/settings-notifications.fixtures';
export * as settingsCalendarFixtures from './view-models/settings-calendar.fixtures';
export * as settingsPrivateChatsFixtures from './view-models/settings-private-chats.fixtures';
export { SettingsPrivateChatsScreenView } from './screens/settings-private-chats-screen';
export * as settingsBlockedFixtures from './view-models/settings-blocked.fixtures';
// The pages as a wide screen frames them, beside the list.
export { SettingsHomePreview, SettingsPagePreview } from './screens/settings-preview';
