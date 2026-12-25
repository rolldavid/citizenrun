import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { JSX } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import { resetRouterMock, routerModule } from '@/test/router-mock';
import { linksFake } from '@/test/platform/links';
import { Dialog } from '@/ui/components/dialog';

import { CreateDialogHost } from './create-dialog-host';

vi.mock('expo-router', async () => (await import('@/test/router-mock')).routerModule);
vi.mock('expo-constants', () => ({ default: { expoConfig: null } }));
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

const FILE = 'https://app.example.test/_expo/static/js/web/create-dialog-0123456789abcdef.js';
/** The requests for the dialog's code, each answered when a case says so. */
const code = vi.hoisted(() => ({
  asked: [] as { come: () => void; fail: () => void }[],
  forget: (): void => undefined,
}));

vi.mock('@/lib/on-demand', async (importOriginal) => {
  type Source = { useParts: () => unknown };
  const actual = await importOriginal<{ onDemand: (fetch: () => Promise<unknown>) => Source }>();
  return {
    ...actual,
    onDemand: (fetchParts: () => Promise<unknown>) => {
      const fresh = (): Source =>
        actual.onDemand(
          () =>
            new Promise((resolve, reject) => {
              code.asked.push({
                come: () => {
                  resolve(fetchParts());
                },
                fail: () => {
                  reject(new Error(`Loading module ${FILE} failed.\n(error: ${FILE})`));
                },
              });
            }),
        );
      let source = fresh();
      code.forget = () => {
        source = fresh();
      };
      return { useParts: () => source.useParts() };
    },
  };
});

// What the code draws: a dialog of the app in the same frame.
vi.mock('./create-dialog', () => ({
  CreateDialog: ({
    behind,
    onClose,
    takesOver,
  }: {
    behind: boolean;
    onClose: () => void;
    takesOver: boolean;
  }): JSX.Element => (
    <Dialog
      open={!behind}
      takesOver={takesOver}
      size="media"
      title="Create"
      onClose={onClose}
      testID="probe.create"
    >
      <span>{takesOver ? 'stands' : 'enters'}</span>
    </Dialog>
  ),
}));

beforeEach(() => {
  resetRouterMock();
  // Each case starts with none of the dialog's code loaded.
  code.forget();
  code.asked = [];
});

function draw(): () => void {
  const onClose = vi.fn<() => void>();
  renderWithProviders(<CreateDialogHost onClose={onClose} />);
  return onClose;
}

it('stands at once with loading blocks and a way out, and gives its place to Create', async () => {
  const onClose = draw();
  expect(screen.getByTestId('post.create-dialog')).toBeDefined();
  expect(screen.getByTestId('post.studio-waiting')).toBeDefined();
  fireEvent.click(screen.getByTestId('post.close'));
  expect(onClose).toHaveBeenCalledTimes(1);

  await act(async () => {
    code.asked[0]?.come();
    await Promise.resolve();
  });
  const create = await screen.findByTestId('probe.create');
  expect(screen.queryByTestId('post.create-dialog')).toBeNull();
  // It stands at once: the dialog does not leave and come again.
  expect(create.textContent).toBe('stands');
  // And taking the place closes nothing.
  expect(onClose).toHaveBeenCalledTimes(1);
});

it('opens Create itself once the code is there, with its own entrance', async () => {
  draw();
  await act(async () => {
    code.asked[0]?.come();
    await Promise.resolve();
  });
  await screen.findByTestId('probe.create');
  cleanup();
  draw();
  expect(screen.getByTestId('probe.create').textContent).toBe('enters');
  expect(code.asked).toHaveLength(1);
});

it('says that the code did not come, and tries again', async () => {
  draw();
  await act(async () => {
    code.asked[0]?.fail();
    await Promise.resolve();
  });
  expect(await screen.findByTestId('post.studio-failed')).toBeDefined();
  expect(screen.getByTestId('post.create-dialog')).toBeDefined();
  expect(linksFake.calls.filter((call) => call.op === 'reloadOnce')).toEqual([]);

  fireEvent.click(screen.getByTestId('post.studio-retry'));
  expect(await screen.findByTestId('post.studio-waiting')).toBeDefined();
  await act(async () => {
    code.asked[1]?.come();
    await Promise.resolve();
  });
  expect(await screen.findByTestId('probe.create')).toBeDefined();
});

it('steps behind another page while its code loads, and closes nothing', async () => {
  const onClose = vi.fn<() => void>();
  const { rerender } = renderWithProviders(<CreateDialogHost onClose={onClose} />);
  rerender(<CreateDialogHost behind={true} onClose={onClose} />);
  await waitFor(() => {
    expect(screen.queryByTestId('post.create-dialog')).toBeNull();
  });
  rerender(<CreateDialogHost onClose={onClose} />);
  expect(screen.getByTestId('post.create-dialog')).toBeDefined();
  expect(onClose).not.toHaveBeenCalled();
});

it.each(['waiting', 'open'] as const)(
  'behind a page a link opened while it is %s, it leaves the focus there and takes it back',
  async (stage) => {
    function Pages(): JSX.Element {
      const covered = routerModule.usePathname() !== '/';
      return (
        <>
          <div style={covered ? { display: 'none' } : {}}>
            <h1 tabIndex={-1}>Fixture home</h1>
          </div>
          {covered ? <h1 tabIndex={-1}>Fixture office</h1> : null}
          <CreateDialogHost behind={covered} onClose={() => undefined} />
        </>
      );
    }
    const go = (path: string): void => {
      act(() => {
        routerModule.router.push(path);
      });
    };
    const come = async (): Promise<void> => {
      await act(async () => {
        code.asked[0]?.come();
        await Promise.resolve();
      });
    };
    renderWithProviders(<Pages />);
    if (stage === 'open') {
      await come();
      await screen.findByTestId('probe.create');
    }
    go('/office/fixture');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    await waitFor(() => {
      expect(document.activeElement?.textContent).toBe('Fixture office');
    });
    // Its code may come while it waits there: nothing stands over the page, and nothing takes the focus.
    if (stage === 'waiting') {
      await come();
    }
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement?.textContent).toBe('Fixture office');
    go('/');
    const back = await screen.findByTestId('probe.create');
    await waitFor(() => {
      expect(back.contains(document.activeElement)).toBe(true);
    });
  },
);
