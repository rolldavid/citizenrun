import { useEffect } from 'react';
import type { JSX } from 'react';

import type { ScanModule, ScanSurfaceProps } from '@/platform/scan/types';

export type ScanFakeCall = { op: 'code' } | { op: 'failed' };

const calls: ScanFakeCall[] = [];
const state: { supported: boolean; surface: ScanSurfaceProps | null } = {
  supported: true,
  surface: null,
};

function Surface(props: ScanSurfaceProps): JSX.Element {
  useEffect(() => {
    state.surface = props;
  });
  return <div data-testid={props.testID} />;
}

export const scan: ScanModule = {
  get supported() {
    return state.supported;
  },
  Surface,
};

export const scanFake = {
  calls: calls as readonly ScanFakeCall[],
  setSupported: (value: boolean): void => {
    state.supported = value;
  },
  /** The camera sees a code; its text is never recorded. */
  see: (text: string): void => {
    calls.push({ op: 'code' });
    state.surface?.onCode(text);
  },
  fail: (): void => {
    calls.push({ op: 'failed' });
    state.surface?.onFailed();
  },
  reset: (): void => {
    calls.length = 0;
    state.supported = true;
    state.surface = null;
  },
};
