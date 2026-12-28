import { act, fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';

import type { CountryState } from '../country';
import { CountryStates, stateAfterKey } from './country-states';

function state(code: string, bounds: CountryState['bounds']): CountryState {
  const point = [(bounds[0] + bounds[2]) / 2, (bounds[1] + bounds[3]) / 2] as const;
  return { code, districtId: `d_fixture_${code}`, id: 1, rings: [], bounds, point };
}

const STATES = [
  state('CO', [-109, 37, -102, 41]),
  state('NC', [-84.3, 33.8, -75.4, 36.6]),
  state('RI', [-71.9, 41.1, -71.1, 42]),
  state('NV', [-120, 35, -114, 42]),
];
const VIEW = { bounds: [-130, 10, -65, 60] as const, zoom: 2.2 };

function drawStates() {
  const onOpen = vi.fn();
  const onFocusState = vi.fn();
  renderWithProviders(
    <CountryStates states={STATES} view={VIEW} onOpen={onOpen} onFocusState={onFocusState} />,
  );
  const names = (): (string | null)[] =>
    screen.getAllByRole('button').map((button) => button.getAttribute('aria-label'));
  return { onOpen, onFocusState, names };
}

describe('CountryStates', () => {
  it('names every state in the order of the alphabet and opens the one that is pressed', () => {
    const { onOpen, names } = drawStates();
    expect(names()).toEqual([
      'Colorado, open',
      'Nevada, open',
      'North Carolina, open',
      'Rhode Island, open',
    ]);
    fireEvent.click(screen.getByTestId('explore.map-state-nv'));
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(STATES[3]);
  });

  it('is one Tab stop: the arrows and the first letter go from state to state', () => {
    const { onFocusState } = drawStates();
    const at = (code: string): HTMLElement => screen.getByTestId(`explore.map-state-${code}`);
    act(() => {
      at('co').focus();
    });
    expect(onFocusState).toHaveBeenLastCalledWith('CO');
    fireEvent.keyDown(at('co'), { key: 'ArrowRight' });
    expect(document.activeElement).toBe(at('nv'));
    expect(onFocusState).toHaveBeenLastCalledWith('NV');
    fireEvent.keyDown(at('nv'), { key: 'n' });
    expect(document.activeElement).toBe(at('nc'));
    expect(at('nc').tabIndex).toBe(0);
    expect(at('co').tabIndex).toBe(-1);
    act(() => {
      at('nc').blur();
    });
    expect(onFocusState).toHaveBeenLastCalledWith(null);
  });

  it('shows the focus on the smallest state in a box the eye can find', () => {
    drawStates();
    const box = screen.getByTestId('explore.map-state-ri').parentElement;
    expect(parseFloat(box?.style.width ?? '')).toBeGreaterThanOrEqual(24);
    expect(parseFloat(box?.style.height ?? '')).toBeGreaterThanOrEqual(24);
  });
});

describe('stateAfterKey', () => {
  const NAMES = ['Iowa', 'Kansas', 'Maine', 'Maryland'];

  it('goes round at both ends and to the next one of a letter', () => {
    expect(stateAfterKey('ArrowDown', 3, NAMES)).toBe(0);
    expect(stateAfterKey('ArrowLeft', 0, NAMES)).toBe(3);
    expect(stateAfterKey('Home', 2, NAMES)).toBe(0);
    expect(stateAfterKey('End', 0, NAMES)).toBe(3);
    expect(stateAfterKey('m', 0, NAMES)).toBe(2);
    expect(stateAfterKey('M', 2, NAMES)).toBe(3);
    expect(stateAfterKey('m', 3, NAMES)).toBe(2);
    expect(stateAfterKey('x', 0, NAMES)).toBeNull();
    expect(stateAfterKey('Tab', 0, NAMES)).toBeNull();
    expect(stateAfterKey('Enter', 0, NAMES)).toBeNull();
  });
});
