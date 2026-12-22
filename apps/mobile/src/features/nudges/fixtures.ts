// The feature's fixtures, for the screen registry, other fixtures and tests only: no screen,
// view-model or other production module imports this file, so no fixture reaches a route's
// bundle (D-1053).
export * as nudgesFixtures from './screens/__fixtures__/nudges.fixtures';
// The frame the registry draws those fixtures in. The feature's index does not name it: the root
// layout reads that index, and the frame is drawn on the development routes only.
export { NudgesSpecimenScreenView } from './screens/nudges-specimen-screen';
export type { NudgesSpecimen } from './screens/nudges-specimen-screen';
