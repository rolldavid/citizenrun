import { act, screen } from '@testing-library/react';
import { createElement } from 'react';
import type { ComponentType, ReactElement } from 'react';
import type { ViewProps } from 'react-native';
import { expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';

import { PostGridLoading } from './post-grid-loading';

// The props each View receives, so the test can run the layout callback that jsdom never runs.
const views = vi.hoisted(() => ({ props: [] as Record<string, unknown>[] }));

vi.mock('react-native', async (importOriginal) => {
  const actual = await importOriginal<{ View: ComponentType<ViewProps> }>();
  return {
    ...actual,
    View: (props: ViewProps): ReactElement => {
      views.props.push({ ...props });
      return createElement(actual.View, props);
    },
  };
});

const GRID = 'post-grid';

it('keeps the place of its squares before it knows its width', () => {
  renderWithProviders(<PostGridLoading testID={GRID} />);
  const grid = screen.getByTestId(GRID);
  // Nothing is drawn yet, and what stands under the grid already has its place.
  expect(grid.childElementCount).toBe(0);
  expect(grid.style.aspectRatio).toMatch(/^1\b/);
  const onLayout = views.props.findLast((each) => each['testID'] === GRID)?.['onLayout'];
  if (typeof onLayout !== 'function') {
    throw new Error('the grid does not read its width');
  }
  act(() => {
    onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 390 } } });
  });
  // The three rows then make the same height themselves.
  expect(grid.childElementCount).toBe(3);
  expect(grid.style.aspectRatio).toBe('');
});
