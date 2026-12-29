import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';
import { size } from '@/ui/tokens';

import { OfficialLink } from './official-link';
import { STATES } from './official-link.fixtures';

vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

describe('OfficialLink', () => {
  it('is one named link to the official text, with a whole target and no words', () => {
    renderWithProviders(<OfficialLink {...STATES.rest} />);
    const link = screen.getByRole('link', {
      name: 'Read the official eligibility rule, opens in your browser',
    });
    expect(link).toBe(screen.getByTestId(STATES.rest.testID));
    expect(link.getAttribute('href')).toBe('https://law.example.gov/code/12');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.textContent).toBe('');
    expect(link.querySelectorAll('svg')).toHaveLength(1);
    const box = link.querySelector<HTMLElement>(`[style*="width: ${String(size.target)}px"]`);
    expect(box?.style.height).toBe(`${String(size.target)}px`);
  });
});
