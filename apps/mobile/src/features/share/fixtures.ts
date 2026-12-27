// The feature's fixtures, for the screen registry, other fixtures and tests only: no screen,
// view-model or other production module imports this file, so no fixture reaches a route's bundle.
export * as shareSheetFixtures from './view-models/share-sheet.fixtures';
export { FIXTURE_NOW as SHARE_FIXTURE_NOW } from '@/ui/present/office-summary.fixtures';
// The window itself, for the preview screen that draws it from a fixture: the index leaves it out,
// so a page with a share icon loads none of the cards.
export { ShareSheet } from './components/share-sheet';
export type { ShareSheetViewModel } from './view-models/share-sheet.types';
