export { useAvatarPhoto } from './view-models/use-avatar-photo';
export type { AvatarPhoto } from './view-models/use-avatar-photo';
export { useHandleCheck } from './view-models/use-handle-check';
export type { HandleChecker } from './view-models/use-handle-check';
export { useIssuesEditor } from './view-models/use-issues-editor';
export { setHandleRefusal } from './view-models/handle-check';
export type { HandleCheckState } from './view-models/handle-check';
export { centredSquare, failureOfAttach } from './view-models/photo-steps';
export type { OnboardingPhotoViewModel, PhotoFailure } from './view-models/photo.types';
export type { OnboardingHandleViewModel } from './view-models/handle.types';
export type { OnboardingIssuesData, OnboardingIssuesViewModel } from './view-models/issues.types';
export type {
  LocationSubmitError,
  OnboardingLocationViewModel,
} from './view-models/location.types';
export type { DistrictRevealViewModel } from './view-models/reveal.types';
export { useLocationFlow } from './view-models/use-location-flow';
export type { LocationFlow, LocationFlowOptions } from './view-models/use-location-flow';
export { invalidateAfterLocationChange } from './data/location-requests';
// For fixture files only
export { FIXTURE_DISTRICTS, FIXTURE_SUGGESTIONS } from './view-models/__fixtures__/location';
export * as photoFixtures from './view-models/photo.fixtures';
export * as handleFixtures from './view-models/handle.fixtures';
export * as issuesFixtures from './view-models/issues.fixtures';
export * as locationFixtures from './view-models/location.fixtures';
export * as revealFixtures from './view-models/reveal.fixtures';
export {
  OnboardingPhotoScreen,
  OnboardingPhotoScreenView,
} from './screens/onboarding-photo-screen';
export {
  OnboardingHandleScreen,
  OnboardingHandleScreenView,
} from './screens/onboarding-handle-screen';
export {
  OnboardingIssuesScreen,
  OnboardingIssuesScreenView,
} from './screens/onboarding-issues-screen';
export {
  OnboardingLocationScreen,
  OnboardingLocationScreenView,
} from './screens/onboarding-location-screen';
export { OnboardingRevealScreenView } from './screens/onboarding-reveal-screen';
export { LocationControlsView } from './screens/location-controls-view';
export type { LocationControlsViewProps } from './screens/location-controls-view';
export { IssuesStepView } from './screens/issues-step-view';
export type { IssuesStepViewProps, IssuesStepVm } from './screens/issues-step-view';
