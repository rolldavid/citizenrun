// The feature's fixtures, for the screen registry, other fixtures and tests only: no screen,
// view-model or other production module imports this file, so no fixture reaches a route's
// bundle (D-1053).
export * as groupFixtures from './view-models/group.fixtures';
export * as inboxFixtures from './view-models/inbox.fixtures';
// The views the registry draws those fixtures with. The feature's index does not name them: what
// reads the unread counts through it would carry the screen with it.
export { InboxScreenView } from './screens/inbox-screen';
export * as newChatFixtures from './view-models/new-chat.fixtures';
export * as roomFixtures from './view-models/room.fixtures';
export * as threadFixtures from './view-models/thread.fixtures';
export { ThreadScreenView } from './screens/thread-screen';
export {
  GroupPreview,
  MessagesSplitPreview,
  NewChatPreview,
  RoomScreenPreview,
  ThreadScreenPreview,
} from './screens/thread-screen-preview';
export {
  EncryptedAskPreview,
  KeepCardPreview,
  LockedChatsPreview,
  StillYoursPreview,
} from './screens/unlock-preview';
