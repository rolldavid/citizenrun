import type { JSX } from 'react';

import type { AddViewModel } from '../view-models/sealed.types';
import { useCamera } from '../view-models/use-camera';

import { AddSheet } from './add-sheet';

const NO_CODE = (): void => undefined;

/** The sheet of a device in use, with its camera in it as long as the sheet waits for a code. */
export function ScanningSheet({ vm }: { vm: AddViewModel }): JSX.Element {
  const { onCode, step } = vm;
  const isReading = vm.open && step.kind === 'camera' && onCode !== undefined;
  const { state, Surface, onSeen, onFailed } = useCamera(isReading, onCode ?? NO_CODE);
  if (!isReading) return <AddSheet vm={vm} />;
  return (
    <AddSheet
      vm={{ ...vm, step: { kind: 'camera', state } }}
      camera={<Surface onCode={onSeen} onFailed={onFailed} testID="sealed.scan" />}
    />
  );
}
