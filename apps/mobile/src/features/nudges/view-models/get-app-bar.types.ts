import type { QrPopoverState } from './public-page.types';

/** The announcement bar above the shell on the web (C-GetAppBar). */
export type GetAppBarViewModel = {
  showing: boolean;
  text: string;
  /** What a phone says in its place. */
  shortText: string;
  buttonLabel: string;
  onGetApp: () => void;
  onClose: () => void;
  qr: QrPopoverState;
  reserveSlot: boolean; // true on a taken-over public page while the bar is closed
};
