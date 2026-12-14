import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  closeCreateDialog,
  isCreateDialogOpen,
  openCreateDialog,
  resetCreateDialog,
  subscribeCreateDialog,
} from './create-dialog-store';

afterEach(() => {
  resetCreateDialog();
});

describe('the create dialog store', () => {
  it('opens, closes and tells subscribers', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeCreateDialog(listener);
    expect(isCreateDialogOpen()).toBe(false);

    openCreateDialog();
    expect(isCreateDialogOpen()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(1);

    // Opening an open dialog changes nothing and tells no one.
    openCreateDialog();
    expect(listener).toHaveBeenCalledTimes(1);

    closeCreateDialog();
    expect(isCreateDialogOpen()).toBe(false);
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    openCreateDialog();
    expect(isCreateDialogOpen()).toBe(true);
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
