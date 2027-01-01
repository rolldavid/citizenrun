import { useCallback, useEffect, useRef, useState } from 'react';
import type { ComponentType } from 'react';
import { AppState } from 'react-native';

import { SEALED } from '@/lib/private-chats';
import { links } from '@/platform/links';
import { scan } from '@/platform/scan';
import type { ScanSurfaceProps } from '@/platform/scan';
import { upload } from '@/platform/upload';

import type { CameraState } from './places.types';

/** Whether the camera may be used; asks for it once where the person has not answered yet. */
async function leaveToUse(): Promise<CameraState> {
  if (!scan.supported) return 'off';
  try {
    const known = await upload.getCameraPermission();
    const state =
      known === 'undetermined' || known === 'denied'
        ? await upload.requestCameraPermission()
        : known;
    return state === 'granted' ? 'on' : state === 'unsupported' ? 'off' : 'blocked';
  } catch {
    return 'off';
  }
}

/** The same after the person was away, perhaps in the system's settings; asks for nothing. */
async function hasLeaveNow(): Promise<boolean> {
  try {
    return (await upload.getCameraPermission()) === 'granted';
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
  /** Null where the system's settings cannot be opened from here. */
  onOpenSettings: (() => void) | null;
} {
  const [state, setState] = useState<CameraState>('asking');
  const told = useRef<{ text: string; at: number } | null>(null);

  useEffect(() => {
    if (!isReading) return undefined;
    let isGone = false;
    told.current = null;
    const settle = async (): Promise<void> => {
      const leave = await leaveToUse();
      if (!isGone) setState(leave);
    };
    const settleAgain = async (): Promise<void> => {
      const isGiven = scan.supported && (await hasLeaveNow());
      if (!isGone && isGiven) setState((was) => (was === 'blocked' ? 'on' : was));
    };
    void settle();
    const coming = AppState.addEventListener('change', (next) => {
      if (next === 'active') void settleAgain();
    });
    return () => {
      isGone = true;
      coming.remove();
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
  const onOpenSettings = useCallback((): void => {
    void links.openAppSettings();
  }, []);
  return {
    state,
    Surface: scan.Surface,
    onSeen,
    onFailed,
    onOpenSettings: links.appSettingsSupported ? onOpenSettings : null,
  };
}
