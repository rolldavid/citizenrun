import { useCallback, useEffect, useRef, useState } from 'react';
import type { ComponentType } from 'react';

import { SEALED } from '@/lib/private-chats';
import { scan } from '@/platform/scan';
import type { ScanSurfaceProps } from '@/platform/scan';
import { upload } from '@/platform/upload';

import type { AddViewModel } from './sealed.types';

export type CameraState = Extract<AddViewModel['step'], { kind: 'camera' }>['state'];

/** Whether the camera may be used; asks for it once where the person has not answered yet. */
async function mayUseCamera(): Promise<boolean> {
  try {
    const known = await upload.getCameraPermission();
    const state =
      known === 'undetermined' || known === 'denied'
        ? await upload.requestCameraPermission()
        : known;
    return state === 'granted';
  } catch {
    return false;
  }
}

/** The device's camera for as long as somebody waits for a code. */
export function useCamera(
  isReading: boolean,
  onCode: (text: string) => void,
): {
  state: CameraState;
  Surface: ComponentType<ScanSurfaceProps>;
  onSeen: (text: string) => void;
  onFailed: () => void;
} {
  const [state, setState] = useState<CameraState>('asking');
  const told = useRef<{ text: string; at: number } | null>(null);

  useEffect(() => {
    if (!isReading) return undefined;
    let isGone = false;
    told.current = null;
    const settle = async (): Promise<void> => {
      const may = scan.supported && (await mayUseCamera());
      if (!isGone) setState(may ? 'on' : 'off');
    };
    void settle();
    return () => {
      isGone = true;
      setState('asking');
    };
  }, [isReading]);

  const onSeen = useCallback(
    (text: string): void => {
      const now = Date.now();
      const last = told.current;
      // The camera tells a code as long as it sees it.
      if (last !== null && last.text === text && now - last.at < SEALED.scanAgainMs) return;
      told.current = { text, at: now };
      onCode(text);
    },
    [onCode],
  );
  const onFailed = useCallback((): void => {
    setState('off');
  }, []);
  return { state, Surface: scan.Surface, onSeen, onFailed };
}
