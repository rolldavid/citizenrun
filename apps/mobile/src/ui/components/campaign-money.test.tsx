import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { renderWithProviders } from '@/test/render';

import { CampaignMoney } from './campaign-money';
import type { CampaignMoneyProps } from './campaign-money';
import { GROUND, PREVIEW, STATES } from './campaign-money.fixtures';

// react-native-svg names its CommonJS build as `main`. The test resolver picks that build, and it
// loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('an interface icon loads no asset');
  },
}));

const PAYMENTS_NOTE =
  'Payments filed with no category are grouped by the purpose the campaign wrote.';

function draw(props: CampaignMoneyProps): HTMLElement {
  cleanup();
  renderWithProviders(<CampaignMoney {...props} />);
  return screen.getByTestId(props.testID);
}

describe('CampaignMoney', () => {
  it('renders every state', () => {
    const errors = vi.spyOn(console, 'error');
    for (const theme of ['light', 'dark'] as const) {
      for (const textScale of [1, 1.3, 2]) {
        for (const [state, props] of Object.entries<CampaignMoneyProps>(STATES)) {
          cleanup();
          renderWithProviders(<CampaignMoney {...props} />, { theme, textScale });
          const root = screen.getByTestId(props.testID);
          expect(root.textContent, state).not.toContain('{{');
          expect(root.textContent, state).not.toBe('');
        }
      }
    }
    expect(errors).not.toHaveBeenCalled();
    expect(PREVIEW).toEqual({});
    expect(GROUND).toEqual({});
  });

  it('says each amount whole, and keeps what it was spent on behind the control', () => {
    const root = draw(STATES.default);
    expect(
      within(root)
        .getAllByRole('img')
        .map((node) => node.getAttribute('aria-label')),
    ).toEqual([
      ...STATES.default.spent.figures.map((figure) => figure.said),
      ...STATES.default.own.figures.map((figure) => figure.said),
    ]);
    expect(within(root).queryByText('Advertising')).toBeNull();
    fireEvent.click(within(root).getByRole('button', { name: 'See what it was spent on' }));
    expect(within(root).getByText('Advertising')).toBeTruthy();
    expect(within(root).getByText('$1,204,500')).toBeTruthy();
    expect(within(root).getByText(PAYMENTS_NOTE)).toBeTruthy();
  });

  it('says that nothing was put in as a sentence, and nothing of what is not known', () => {
    const none = draw(STATES.cashAlone);
    expect(none.textContent).toContain(STATES.cashAlone.own.line);
    expect(none.textContent).toContain('$0');
    expect(none.textContent).not.toContain('Own loans');
    const loan = draw(STATES.loanAlone);
    expect(loan.textContent).toContain('Own loans');
    expect(loan.textContent).not.toMatch(/Own gifts|not known/u);
  });
});
