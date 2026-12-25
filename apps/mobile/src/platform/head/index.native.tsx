import type { HeadModule } from './types';

// expo-router/head needs a configured head origin on iOS; phones have no theme-color tag and no
// document title (D-820, D-821). The system's modal stack already lets only the top modal speak.
export const head: HeadModule = {
  ThemeColor: () => null,
  Title: () => null,
  CoveredView: () => null,
  HiddenLayer: () => null,
  ModalLayer: () => null,
  pageLines: false,
};

export type * from './types';
