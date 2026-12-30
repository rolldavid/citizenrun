import { lazy } from 'react';

export const LandingScreen = lazy(async () => ({
  default: (await import('./screens/landing-route')).LandingScreen,
}));
