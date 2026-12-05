import * as personBaseFixtures from './view-models/person.fixtures';
import * as personSectionFixtures from './view-models/person-sections.fixtures';

export { PersonScreen, PersonScreenView } from './screens/person-screen';
export type { PersonScreenProps } from './screens/person-screen';
export type { PersonReadyData, PersonViewModel } from './view-models/person.types';
export { showsSolicitingControl } from './view-models/soliciting';
/** Every state of SCR-c-slug: the page's own, then its Funding block's. */
export const personFixtures = { ...personBaseFixtures, ...personSectionFixtures };
export { OwnProfileScreen, OwnProfileScreenView } from './screens/own-profile-screen';
export { useOwnProfileViewModel } from './view-models/use-own-profile-view-model';
export type {
  OwnProfileTab,
  OwnProfileViewModel,
  RunningEntry,
} from './view-models/own-profile.types';
export * as ownProfileFixtures from './view-models/own-profile.fixtures';
