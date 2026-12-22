import { StatusBar as ExpoStatusBar } from 'expo-status-bar';
import type { ComponentType } from 'react';

/**
 * The status bar's own colors. The browser build of expo-status-bar draws nothing and declares no
 * props, so the one prop the app sets is named here for every platform.
 */
export const StatusBar: ComponentType<{ style: 'light' | 'dark' }> = ExpoStatusBar;
