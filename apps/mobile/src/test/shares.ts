import { resetSeatLine } from '@/features/share/view-models/seat-line';
import type { ShareTarget } from '@/features/share';
import { closeShare, resetShareStore } from '@/features/share/view-models/share-store';
import { setSharesOpen, shareWindow, showSharesOpen } from '@/lib/shares-open';

/** Draws the pages with sharing open; the setup file closes it again after each test. */
export function openSharing(): void {
  showSharesOpen(true);
}

/** What the share window was opened on by the last press, which is then closed; null when it is not open. */
export function takeShared(): ShareTarget | null {
  const { open, opening } = shareWindow();
  closeShare();
  return open ? (opening?.target ?? null) : null;
}

/** Closed, as for an account that has said so: called before the first test and after each one. */
export function resetSharing(): void {
  resetShareStore();
  resetSeatLine();
  setSharesOpen(false);
  showSharesOpen(null);
}
