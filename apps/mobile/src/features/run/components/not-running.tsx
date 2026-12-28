import { typeRoles } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { RunPlanReady } from '@/features/run/view-models/run-plan.types';
import { useRunPress } from '@/lib/run-request';
import { Button } from '@/ui/components/button';
import { EmptyState } from '@/ui/components/empty-state';
import { Link } from '@/ui/components/link';
import { presentRunSlot } from '@/ui/present';
import { size, space } from '@/ui/tokens';

type NotRunningProps = {
  data: Extract<RunPlanReady, { kind: 'notRunning' }>;
  t: TFunction;
};

// The button keeps its own width, so the row centres it under the sentence.
const RUN: ViewStyle = { flexDirection: 'row', justifyContent: 'center' };
const OFFICE: ViewStyle = { marginTop: space.x4, alignItems: 'center' };
// The gap to the button is wider than what the link's target takes of it.
const LINK_DRAWN = { width: size.target, height: typeRoles.body.lineHeight };

/**
 * The run plan of an office the person is not running for: one sentence, the Run button, and the
 * way back to the office. Where running is not open, the button is off and says why.
 */
export function NotRunning({ data, t }: NotRunningProps): JSX.Element {
  const slot = presentRunSlot(data.actions, t);
  const { waiting, press } = useRunPress(data.actions.onRun, slot.state === 'idle');
  return (
    <View>
      <EmptyState art="none" title={t('run:notRunning.title')} />
      <View style={RUN}>
        {slot.state === 'unavailable' ? (
          <Button variant="run" label={slot.label} disabled={true} testID="run.not-running-run" />
        ) : (
          <Button
            variant="run"
            label={t('common:ui.actions.runLong')}
            busy={waiting}
            onPress={press}
            testID="run.not-running-run"
          />
        )}
      </View>
      <View style={OFFICE}>
        <Link href={data.officeHref} drawn={LINK_DRAWN} testID="run.not-running-office">
          {t('run:notRunning.office')}
        </Link>
      </View>
    </View>
  );
}
