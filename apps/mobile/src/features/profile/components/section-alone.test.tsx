import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import type { JSX } from 'react';
import { afterEach, expect, it, vi } from 'vitest';

import { onDemand } from '@/lib/on-demand';
import { renderWithProviders } from '@/test/render';

import { SectionAlone } from './section-alone';

vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

afterEach(cleanup);

/** A section whose code answers as `fetchCode` does. */
function draw(fetchCode: () => Promise<{ words: string }>): void {
  const { useParts } = onDemand(fetchCode);
  function Section(): JSX.Element {
    return (
      <SectionAlone load={useParts()}>
        {({ words }) => createElement('p', { 'data-testid': 'section' }, words)}
      </SectionAlone>
    );
  }
  renderWithProviders(<Section />);
}

it('keeps its frame until the code is here, then draws the section alone', async () => {
  draw(() => Promise.resolve({ words: 'the money' }));
  expect(screen.getByTestId('person.section-alone')).toBeTruthy();
  expect((await screen.findByTestId('section')).textContent).toBe('the money');
  expect(screen.queryByTestId('person.section-alone')).toBeNull();
});

it('says that the code could not be fetched, and tries again', async () => {
  let fails = true;
  draw(() =>
    fails ? Promise.reject(new Error('no connection')) : Promise.resolve({ words: 'the votes' }),
  );
  const retry = await screen.findByTestId('person.screen-retry');
  expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  fails = false;
  fireEvent.click(retry);
  await waitFor(() => {
    expect(screen.getByTestId('section').textContent).toBe('the votes');
  });
});
