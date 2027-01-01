import type { JSX } from 'react';

import type { ScanViewModel } from '../view-models/places.types';
import { useCamera } from '../view-models/use-camera';

import { ScanSheet } from './scan-sheet';

const NO_CODE = (): void => undefined;

/** The sheet of a phone, with its camera in it as long as the sheet waits for a code. */
export function ScanningSheet({ vm }: { vm: ScanViewModel }): JSX.Element {
  const { onCode, step } = vm;
  const isReading = vm.open && step.kind === 'camera' && onCode !== undefined;
  const { state, Surface, onSeen, onFailed, onOpenSettings } = useCamera(
    isReading,
    onCode ?? NO_CODE,
  );
  if (!isReading) return <ScanSheet vm={vm} />;
  return (
    <ScanSheet
      vm={{ ...vm, step: { ...step, state }, onOpenSettings }}
      camera={<Surface onCode={onSeen} onFailed={onFailed} testID="sealed.scan" />}
    />
  );
}
