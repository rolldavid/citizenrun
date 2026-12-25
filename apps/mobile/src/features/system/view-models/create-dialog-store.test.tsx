import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  closeCreateDialog,
  isCreateDialogOpen,
  openCreateDialog,
  resetCreateDialog,
  subscribeCreateDialog,
  useCreateDialogBehind,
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

describe('the create dialog and the page in front', () => {
  function behindOn(path: string): {
    go: (next: string) => void;
    behind: () => boolean;
  } {
    const hook = renderHook((props: { path: string }) => useCreateDialogBehind(props.path), {
      initialProps: { path },
    });
    return {
      go: (next) => {
        hook.rerender({ path: next });
      },
      behind: () => hook.result.current,
    };
  }

  it('waits behind a page that opens over it, and is back on its own page', () => {
    const at = behindOn('/');
    act(openCreateDialog);
    expect(at.behind()).toBe(false);
    at.go('/office/fixture');
    expect(at.behind()).toBe(true);
    expect(isCreateDialogOpen()).toBe(true);
    at.go('/');
    expect(at.behind()).toBe(false);
  });

  it('comes to the page in front at the next press for Create', () => {
    const at = behindOn('/');
    act(openCreateDialog);
    at.go('/office/fixture');
    act(openCreateDialog);
    expect(at.behind()).toBe(false);
    at.go('/');
    expect(at.behind()).toBe(true);
  });

  it('is in front of the page the address of Create leads to', () => {
    const at = behindOn('/create');
    act(openCreateDialog);
    at.go('/');
    expect(at.behind()).toBe(false);
    at.go('/office/fixture');
    expect(at.behind()).toBe(true);
  });

  it('is behind nothing while it is closed', () => {
    const at = behindOn('/');
    at.go('/office/fixture');
    expect(at.behind()).toBe(false);
  });
});
