import { cleanup, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

import { configureTestApiClient, installApiStub } from '@/test/api-stub';
import type { ApiStub } from '@/test/api-stub';
import { renderWithProviders, setViewport } from '@/test/render';
import { setRoute } from '@/test/router-mock';

import PostRoute from '../../../../app/p/[id]';

vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

let stub: ApiStub;

beforeEach(() => {
  configureTestApiClient();
  stub = installApiStub([]);
});

function draw(id: string): HTMLElement {
  cleanup();
  setRoute(`/p/${id}`, { id });
  renderWithProviders(<PostRoute />);
  return screen.getByTestId('system.post-gone');
}

it('every address of a post says the same, asks nobody and leads to Explore', async () => {
  const pages: string[] = [];
  for (const [width, height] of [
    [360, 740],
    [430, 932],
    [820, 1180],
    [1440, 900],
  ] as const) {
    setViewport(width, height);
    for (const id of ['01890000-0000-7000-8000-000000009901', 'not-an-id']) {
      const page = draw(id);
      const title = screen.getByRole('heading', { level: 1 });
      expect(title.textContent).toBe('This post is not available.');
      expect(document.activeElement).toBe(title);
      const controls = page.querySelectorAll('a, button, [role="button"], [role="link"]');
      expect(controls).toHaveLength(1);
      expect(controls[0]?.getAttribute('href')).toBe('/explore');
      expect(page.textContent).not.toContain(id);
      pages.push(page.textContent);
    }
  }
  expect(new Set(pages).size).toBe(1);
  await Promise.resolve();
  expect(stub.requests).toEqual([]);
});
