import type { ScanModule } from './types';

// A browser shows the code and a phone reads it. The camera library is not imported here: in a browser
// it loads its reader from a foreign address, and the page's policy allows neither that nor the camera.

export const scan: ScanModule = { supported: false, Surface: () => null };

export type * from './types';
