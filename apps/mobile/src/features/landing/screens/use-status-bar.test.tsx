import { act } from '@testing-library/react';
import type { JSX } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';

import { useStatusBar } from './use-status-bar';

const options = vi.hoisted(() => ({ told: [] as string[] }));
vi.mock('expo-router', () => {
  const navigation = {
    setOptions: ({ statusBarStyle }: { statusBarStyle: string }) =>
      options.told.push(statusBarStyle),
  };
  return { useNavigation: () => navigation };
});

type Bar = ReturnType<typeof useStatusBar>;
const seen: { bar: Bar | null } = { bar: null };
function Probe(): JSX.Element {
  const bar = useStatusBar();
  return <i ref={() => void (seen.bar = bar)} />;
}

describe('the status bar over the landing', () => {
  it('is light on the hero and on the last ground, and dark on the page between them', async () => {
    renderWithProviders(<Probe />);
    const at = async (offset: number): Promise<string | undefined> => {
      // The page is told in the next task.
      await act(async () => {
        seen.bar?.onScrolled(offset);
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      return options.told.at(-1);
    };
    act(() => seen.bar?.setGrounds({ heroEnd: 800, closeTop: 4000 }));
    const told: (string | undefined)[] = [];
    for (const offset of [0, 700, 900, 3900, 4100, 1200, 0]) told.push(await at(offset));
    expect(told).toEqual(['light', 'light', 'dark', 'dark', 'light', 'dark', 'light']);
  });
});
