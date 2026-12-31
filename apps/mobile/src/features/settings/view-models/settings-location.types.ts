import type { LocationResult, Me } from '@citizenrun/shared';

import type { LocationFlowViewModel } from '@/features/onboarding';
import type { StateUnavailableViewModel } from '@/features/system';
import type { ViewState } from '@/lib/view-state';

// SCR-settings-location
export type SettingsLocationViewModel = ViewState<
  LocationFlowViewModel & {
    location: Me['location'];
    result:
      | null
      | { kind: 'saved'; districts: LocationResult['districts']; officeCount: number }
      | { kind: 'notCoveredYet'; territory: 'PR' | 'GU' | 'VI' | 'AS' | 'MP' }
      | { kind: 'stateUnavailable'; view: StateUnavailableViewModel };
    removeStatus: 'idle' | 'sending' | 'removed'; // SCR-settings-location: 'removed' once E-ME-14 succeeds
    onRemove: () => void;
  }
>;
