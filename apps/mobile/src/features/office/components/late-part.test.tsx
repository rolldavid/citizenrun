import { cleanup, fireEvent, screen } from '@testing-library/react';
import { useRef } from 'react';
import type { JSX } from 'react';
import type { ViewInstance } from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { onDemand } from '@/lib/on-demand';
import { renderWithProviders } from '@/test/render';
import { Disclosure } from '@/ui/components/disclosure';
import { Text } from '@/ui/components/text';

import { LatePart } from './late-part';

const connection = vi.hoisted(() => ({ online: true }));
vi.mock('@/lib/view-models/query', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useIsOnline: () => connection.online,
}));
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

type Parts = { words: string };

function draw(load: () => Promise<Parts>): void {
  cleanup();
  const source = onDemand(load);
  const Page = (): JSX.Element => {
    const opener = useRef<ViewInstance>(null);
    return (
      <Disclosure
        labels={{ open: 'the line', close: 'the line' }}
        icon="clock"
        controlRef={opener}
        testID="line"
      >
        <LatePart
          source={source}
          opener={opener}
          waiting={<Text role="caption">waiting</Text>}
          testID="late"
        >
          {({ words }) => <Text role="caption">{words}</Text>}
        </LatePart>
      </Disclosure>
    );
  };
  renderWithProviders(<Page />);
  fireEvent.click(screen.getByTestId('line'));
}

afterEach(() => {
  connection.online = true;
});

describe('a part of a block whose code comes when it is opened', () => {
  it('waits in its own place, then stands', async () => {
    draw(() => Promise.resolve({ words: 'the list' }));
    expect(screen.getByText('waiting')).toBeTruthy();
    expect(await screen.findByText('the list')).toBeTruthy();
    expect(screen.queryByText('waiting')).toBeNull();
  });

  it('says in its own place that it did not load, and loads after a press', async () => {
    const load = vi.fn<() => Promise<Parts>>();
    load.mockRejectedValueOnce(new Error('the file did not come'));
    load.mockResolvedValue({ words: 'the list' });
    draw(load);
    expect(await screen.findByText("This didn't load.")).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('the list')).toBeTruthy();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('gives the focus to the line that opened it when its own button goes', async () => {
    const load = vi.fn<() => Promise<Parts>>();
    load.mockRejectedValueOnce(new Error('the file did not come'));
    load.mockResolvedValue({ words: 'the list' });
    draw(load);
    const again = await screen.findByTestId('late-retry');
    again.focus();
    fireEvent.click(again);
    expect(document.activeElement).toBe(screen.getByTestId('line'));
    await screen.findByText('the list');
    expect(document.activeElement).toBe(screen.getByTestId('line'));
  });

  it('says that there is no connection where that is why', async () => {
    connection.online = false;
    draw(() => Promise.reject(new Error('no connection')));
    expect(await screen.findByText('No connection.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });
});
