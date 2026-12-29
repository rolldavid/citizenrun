// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

let fail = false;
vi.mock('../art/state-paths.ts', () => ({
  get STATE_PATHS() {
    if (fail) throw new Error('offline');
    return { CO: 'M0 0l9 9 0 9z' };
  },
}));

const host = document.createElement('div');
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.resetModules();
});
afterEach(() => {
  fail = false;
  vi.useRealTimers();
});

it('loads the shapes with the first picture that needs one, and asks again after a failure', async () => {
  const { useStatePath } = await import('../art/state-path-store.ts');
  function Shape({ state }: { state: string }) {
    return useStatePath(state) ?? 'none';
  }
  fail = true;
  const first = createRoot(host);
  await act(async () => {
    first.render(<Shape state="CO" />);
    await vi.dynamicImportSettled();
  });
  expect(host.textContent).toBe('none');
  fail = false;
  await act(async () => {
    first.render(
      <>
        <Shape state="CO" />
        <Shape key="second" state="ZZ" />
      </>,
    );
    await vi.dynamicImportSettled();
  });
  expect(host.textContent).toBe('M0 0l9 9 0 9znone');
  act(() => {
    first.unmount();
  });
});

it('asks for the shapes again by itself while something waits for them, and at once when the network is back', async () => {
  vi.useFakeTimers();
  const { useStatePaths } = await import('../art/state-path-store.ts');
  function Shapes({ offline }: { offline: boolean }) {
    return Object.keys(useStatePaths(true, offline) ?? {}).join() || 'none';
  }
  const show = async (root: ReturnType<typeof createRoot>, offline: boolean): Promise<void> => {
    await act(async () => {
      root.render(<Shapes offline={offline} />);
      await vi.dynamicImportSettled();
    });
  };
  const wait = async (ms: number): Promise<void> => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
      await vi.dynamicImportSettled();
    });
  };
  fail = true;
  const root = createRoot(host);
  await show(root, false);
  await wait(4000);
  expect(host.textContent).toBe('none');
  // It fails again, and asks again.
  await wait(6000);
  fail = false;
  await wait(5000);
  expect(host.textContent).toBe('CO');
  expect(vi.getTimerCount()).toBe(0);
  act(() => {
    root.unmount();
  });

  vi.resetModules();
  const fresh = await import('../art/state-path-store.ts');
  function Again({ offline }: { offline: boolean }) {
    return Object.keys(fresh.useStatePaths(true, offline) ?? {}).join() || 'none';
  }
  fail = true;
  const second = createRoot(host);
  const draw = async (offline: boolean): Promise<void> => {
    await act(async () => {
      second.render(<Again offline={offline} />);
      await vi.dynamicImportSettled();
    });
  };
  await draw(true);
  expect(host.textContent).toBe('none');
  fail = false;
  await draw(false);
  expect(host.textContent).toBe('CO');
  // What is here stays when the network goes.
  await draw(true);
  expect(host.textContent).toBe('CO');
  act(() => {
    second.unmount();
  });
});

it('asks no more once nothing waits for the shapes', async () => {
  vi.useFakeTimers();
  const { useStatePaths } = await import('../art/state-path-store.ts');
  function Shapes() {
    return Object.keys(useStatePaths(true) ?? {}).join() || 'none';
  }
  fail = true;
  const root = createRoot(host);
  await act(async () => {
    root.render(<Shapes />);
    await vi.dynamicImportSettled();
  });
  expect(vi.getTimerCount()).toBe(1);
  act(() => {
    root.unmount();
  });
  expect(vi.getTimerCount()).toBe(0);
});

it('gives a map the shapes of all the states once it wants them', async () => {
  const { useStatePaths } = await import('../art/state-path-store.ts');
  function Shapes({ wanted }: { wanted: boolean }) {
    return Object.keys(useStatePaths(wanted) ?? {}).join() || 'none';
  }
  const root = createRoot(host);
  const show = (wanted: boolean) =>
    act(async () => {
      root.render(<Shapes wanted={wanted} />);
      await vi.dynamicImportSettled();
    });
  await show(false);
  expect(host.textContent).toBe('none');
  await show(true);
  expect(host.textContent).toBe('CO');
  act(() => {
    root.unmount();
  });
});
