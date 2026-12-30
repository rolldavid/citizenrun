import type { JSX } from 'react';

import { useLandingViewModel } from '../view-models/use-landing-view-model';

import { LandingScreenView } from './landing-screen';

/** The landing with its view-model, in a file of its own that Explore never loads. */
export function LandingScreen(): JSX.Element {
  return <LandingScreenView vm={useLandingViewModel()} />;
}
