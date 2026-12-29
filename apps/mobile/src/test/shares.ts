import { resetSeatLine } from '@/features/share/view-models/seat-line';
import type { ShareTarget } from '@/features/share';
import { resetAsked } from '@/lib/one-question';
import { hideShareWindow, setSharesOpen, shareWindow, showSharesOpen } from '@/lib/shares-open';

/** Draws the pages with sharing open; the setup file closes it again after each test. */
export function openSharing(): void {
  showSharesOpen(true);
}

/** What the share window was opened on by the last press, which is then closed; null when it is not open. */
export function takeShared(): ShareTarget | null {
  const { open, opening } = shareWindow();
  hideShareWindow({ forget: false });
  return open ? (opening?.target ?? null) : null;
}

/** Closed, as for an account that has said so: called before the first test and after each one. */
export function resetSharing(): void {
  hideShareWindow({ forget: true });
  resetSeatLine();
  resetAsked();
  setSharesOpen(false);
  showSharesOpen(null);
}
