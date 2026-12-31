// The feature's fixtures, for the screen registry, other fixtures and tests only: no screen,
// view-model or other production module imports this file, so no fixture reaches a route's
// bundle.
export * as sealedFixtures from './view-models/__fixtures__/sealed';
export * as encryptedAskFixtures from './view-models/encrypted-ask.fixtures';
export * as keepCardFixtures from './view-models/keep-card.fixtures';
export * as lockedChatsFixtures from './view-models/locked-chats.fixtures';
export * as stillYoursFixtures from './view-models/still-yours.fixtures';
