import type { JSX, ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { onDemand } from '@/lib/on-demand';
import { useViewerPresence } from '@/lib/viewer';
import { SystemScreen } from '@/ui/components/system-screen';

// The sheet an answer is given in, with everything a sheet is drawn with: a visitor never needs it,
// so it is no part of what the app starts with (D-1194).
const hostCode = onDemand(() => import('./agreements-host'));

const ROOM: ViewStyle = { flex: 1 };

/** What the root layout draws while an answer is needed: one of the two, or neither. */
export type AgreementsGate = {
  /** Takes the navigator's place until the sheet's code is here. */
  screen: ReactElement | null;
  /** The sheet, over the navigator. */
  overlay: ReactElement | null;
};

/**
 * The code did not come. Nobody goes on without the answer: it is asked for again, or a person who
 * does not agree leaves.
 */
function NotHere({
  onRetry,
  onLogOut,
}: {
  onRetry: () => void;
  onLogOut: () => void;
}): JSX.Element {
  const { t } = useTranslation(['common', 'errors', 'settings']);
  return (
    <SystemScreen
      testID="system.agreements-gone"
      title={t('common:states.errorTitle')}
      body={t('errors:generic')}
      action={{
        label: t('common:ui.retry'),
        onPress: onRetry,
        variant: 'primary',
        testID: 'system.agreements-again',
      }}
      secondaryAction={{
        label: t('settings:logout'),
        onPress: onLogOut,
        testID: 'system.agreements-log-out',
      }}
    />
  );
}

/**
 * SCR-system-agreements for as long as an answer is needed. From the first frame on nobody reaches
 * what is under it (CTL-77): an empty screen stands in the navigator's place until the sheet is here.
 */
export function useAgreementsGate(isNeeded: boolean, onLogOut: () => void): AgreementsGate {
  const { parts, failed, retry } = hostCode.useParts(isNeeded);
  hostCode.useAhead(useViewerPresence() === 'signedIn');
  if (!isNeeded) return { screen: null, overlay: null };
  if (parts !== null) return { screen: null, overlay: <parts.AgreementsHost /> };
  return {
    screen: failed ? (
      <NotHere onRetry={retry} onLogOut={onLogOut} />
    ) : (
      <View style={ROOM} aria-busy={true} testID="system.agreements-coming" />
    ),
    overlay: null,
  };
}
