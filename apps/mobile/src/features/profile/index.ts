export { PersonScreen, PersonScreenView } from './screens/person-screen';
export type { PersonScreenProps } from './screens/person-screen';
export type {
  PersonFundingSection,
  PersonReadyData,
  PersonViewModel,
} from './view-models/person.types';
export { showsSolicitingControl } from './view-models/soliciting';
/** SCR-c-slug's own states; its Funding block's are the funding feature's `personSectionFixtures`. */
export * as personFixtures from './view-models/person.fixtures';
export { loadPersonFunding } from './components/funding-parts';
export { loadPersonRecord } from './components/record-parts';
export { OwnProfileScreen, OwnProfileScreenView } from './screens/own-profile-screen';
export { useOwnProfileViewModel } from './view-models/use-own-profile-view-model';
export type {
  OwnProfileTab,
  OwnProfileViewModel,
  RunningEntry,
} from './view-models/own-profile.types';
export * as ownProfileFixtures from './view-models/own-profile.fixtures';
export { useUserFollowToggle } from './data/user-follow';
export { UserProfileScreen, UserProfileScreenView } from './screens/user-profile-screen';
export type { UserProfileScreenProps } from './screens/user-profile-screen';
export type { UserProfileViewModel } from './view-models/user-profile.types';
export * as userProfileFixtures from './view-models/user-profile.fixtures';
