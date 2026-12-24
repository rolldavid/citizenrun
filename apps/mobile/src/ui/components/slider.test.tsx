import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';

import { Slider } from './slider';
import { STATES } from './slider.fixtures';

describe('Slider', () => {
  it('is a slider with a name and a value', () => {
    const errors = vi.spyOn(console, 'error');
    renderWithProviders(<Slider {...STATES.middle} />);
    const slider = screen.getByRole('slider', { name: 'Size' });
    expect(slider.getAttribute('data-testid')).toBe(STATES.middle.testID);
    expect(slider.getAttribute('aria-valuemin')).toBe('0');
    expect(slider.getAttribute('aria-valuemax')).toBe('100');
    expect(slider.getAttribute('aria-valuenow')).toBe('50');
    expect(slider.tabIndex).toBe(0);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it('the keys step it, and stop at both ends', () => {
    const onChange = vi.fn();
    const view = renderWithProviders(<Slider {...STATES.middle} onChange={onChange} />);
    const slider = screen.getByRole('slider');
    for (const [init, to] of [
      [{ key: 'ArrowRight' }, 51],
      [{ key: 'ArrowUp' }, 51],
      [{ key: 'ArrowLeft' }, 49],
      [{ key: 'ArrowDown' }, 49],
      [{ key: 'ArrowRight', shiftKey: true }, 60],
      [{ key: 'PageDown' }, 40],
      [{ key: 'Home' }, 0],
      [{ key: 'End' }, 100],
    ] as const) {
      fireEvent.keyDown(slider, init);
      expect(onChange, JSON.stringify(init)).toHaveBeenLastCalledWith(to);
    }
    const calls = onChange.mock.calls.length;
    // A key of the page's own, or with a modifier, is left alone.
    fireEvent.keyDown(slider, { key: 'a' });
    fireEvent.keyDown(slider, { key: 'ArrowRight', metaKey: true });
    view.unmount();
    renderWithProviders(<Slider {...STATES.most} onChange={onChange} />);
    fireEvent.keyDown(screen.getByRole('slider'), { key: 'ArrowRight' });
    expect(onChange).toHaveBeenCalledTimes(calls);
  });
});
