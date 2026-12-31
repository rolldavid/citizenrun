import type { ComponentType } from 'react';

export type ScanSurfaceProps = {
  /** The text of a code in view. It is told again and again for as long as the code is seen. */
  onCode: (text: string) => void;
  /** The camera did not start. */
  onFailed: () => void;
  testID: string;
};

/**
 * PM-scan: reads a QR code with the device's camera. The picture stays on the device and nothing of it
 * is kept. The caller holds the camera permission first (PM-upload asks for it).
 */
export interface ScanModule {
  /** False in a browser: its reader would come from a foreign address, which the page's policy forbids. */
  readonly supported: boolean;
  /** Fills the box it stands in. */
  Surface: ComponentType<ScanSurfaceProps>;
}
