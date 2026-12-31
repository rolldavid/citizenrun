/** The question on a device that did not ask for the new way in that waits (D-1241). */
export type WayInRequestedViewModel = {
  open: boolean;
  onClose: () => void;
  /** Signs in again, which ends the wait. */
  onSignIn: () => void;
};
