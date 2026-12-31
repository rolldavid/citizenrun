import { CameraView } from 'expo-camera';
import type { JSX } from 'react';
import { StyleSheet } from 'react-native';

import type { ScanModule, ScanSurfaceProps } from './types';

function Surface({ onCode, onFailed, testID }: ScanSurfaceProps): JSX.Element {
  return (
    <CameraView
      style={StyleSheet.absoluteFill}
      facing="back"
      barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
      onBarcodeScanned={({ data }) => {
        onCode(data);
      }}
      onMountError={onFailed}
      testID={testID}
    />
  );
}

export const scan: ScanModule = { supported: true, Surface };

export type * from './types';
