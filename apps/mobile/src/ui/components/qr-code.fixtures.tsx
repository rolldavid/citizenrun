import { encodeQr } from '@citizenrun/shared/qr';

import type { ColorToken } from '@/ui/tokens';

import type { InteractionPreviewState } from './pressable';
import type { QrCodeProps } from './qr-code';

const LABEL = 'QR code that opens the app on your phone';

export const STATES = {
  // The smallest code the product draws: a short address.
  version2: { matrix: encodeQr('https://go.example.test/'), label: LABEL },
  // A long address: more modules in the same square, each still a whole square.
  version7: { matrix: encodeQr(`https://go.example.test/c/${'a'.repeat(94)}`), label: LABEL },
} as const satisfies Readonly<Record<string, QrCodeProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
