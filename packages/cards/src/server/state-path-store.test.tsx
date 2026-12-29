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

it('tells what waits for the shapes when they come with a later try', async () => {
  const { loadStatePaths, useStatePaths } = await import('../art/state-path-store.ts');
  function Shapes() {
    return Object.keys(useStatePaths(true) ?? {}).join() || 'none';
  }
  const root = createRoot(host);
  fail = true;
  await act(async () => {
    root.render(<Shapes />);
    await vi.dynamicImportSettled();
  });
  await act(() => loadStatePaths());
  expect(host.textContent).toBe('none');
  fail = false;
  await act(() => loadStatePaths());
  expect(host.textContent).toBe('CO');
  act(() => {
    root.unmount();
  });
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
