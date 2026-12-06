// The share menu's view-model. It lives here until the app's shared share menu exists; then this
// file gives way to that one, with the same shape.

/** An item of the share menu's own list, in its order. Funding links offer the link items only. */
export type ShareMenuItemId = 'shareLink' | 'copyLink';

/** The share menu: open with its items, or closed. */
export type ShareMenuViewModel = {
  open: boolean;
  items: readonly ShareMenuItemId[]; // what the device can do, in the menu's order
  notice: { seq: number; kind: 'copied' | 'failed' } | null; // a new seq is a new toast, shown once
  onSelect: (id: ShareMenuItemId) => void; // runs the item on the share the hook prepared
  onClose: () => void; // closes the menu and releases the prepared share of that opening
};
