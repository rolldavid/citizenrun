import { loadRecordCatalogs } from '@citizenrun/shared';
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';

import { FundingSectionBlock } from '../screens/funding-section-screen';
import * as fixtures from '../view-models/funding-section.fixtures';
import type { FundingSectionData, FundingSectionModel } from '../view-models/funding-section.types';

// react-native-safe-area-context 5.11.1 names its CommonJS build as `main`. The test resolver picks
// that build, and it loads the phone's React Native; the module build is the one that runs on the web:
// https://github.com/AppAndFlow/react-native-safe-area-context/blob/v5.11.1/package.json
vi.mock('react-native-safe-area-context', () =>
  vi.importActual('react-native-safe-area-context/lib/module/index.js'),
);
// react-native-svg 15.16.0 names its CommonJS build as `main`. The test resolver picks that build,
// and it loads the phone files; the module build is the one that draws real svg elements on the web.
vi.mock('react-native-svg', () => vi.importActual('react-native-svg/lib/module/index.js'));
// The module build looks an asset up through a module that only the app's bundler provides on the web:
// https://github.com/software-mansion/react-native-svg/blob/v15.16.0/src/lib/resolveAssetUri.web.ts
// A drawing of the app loads no asset, so a call fails the test.
vi.mock('react-native-svg/lib/module/lib/resolveAssetUri', () => ({
  resolveAssetUri: (): never => {
    throw new Error('a drawing of the app loads no asset');
  },
}));

beforeAll(loadRecordCatalogs);
afterEach(cleanup);

const SHEET = 'funding.calm-sheet';

function show(model: FundingSectionModel, over: Partial<FundingSectionData> = {}): void {
  setViewport(390, 844);
  const drawn = model?.status === 'ready' ? { ...model, data: { ...model.data, ...over } } : model;
  renderWithProviders(<FundingSectionBlock model={drawn} folded={true} />);
}

/** How often `text` stands in the section. */
function times(text: string): number {
  return screen.getByTestId('funding.section').textContent.split(text).length - 1;
}

describe('the money behind its row on a person page', () => {
  it('says what was raised once, with no sentence of the reports in the open', () => {
    show(fixtures.fundingCampaignTotals);
    const raised = screen.getByTestId('funding.raised-card').textContent;
    const amount = /\$[\d,]+/u.exec(raised)?.[0] ?? 'no amount';
    expect(times(amount)).toBe(1);
    expect(screen.queryByText(/net of refunds/u)).toBeNull();
    expect(screen.queryByText(/campaign reported raising/u)).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Funding' })).toBeNull();
  });

  it('has at most five committees and one way to all of them', () => {
    const onShowAll = vi.fn();
    show(fixtures.fundingReady, { onShowAll });
    expect(screen.getByTestId('funding.group-campaign-row-4')).toBeDefined();
    expect(screen.queryByTestId('funding.group-campaign-row-5')).toBeNull();
    expect(times('147')).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: 'See all 147' }));
    expect(onShowAll).toHaveBeenCalledWith(2026, 'campaign');
    expect(within(screen.getByTestId(SHEET)).getAllByRole('group').length).toBeGreaterThan(5);
  });

  it("has the limit right under a committee's amount on its sheet, then the sentence", () => {
    show(fixtures.fundingReady);
    fireEvent.click(screen.getByTestId('funding.group-campaign-row-0'));
    const said = screen.getByTestId(SHEET).textContent;
    const limit = said.search(/per election/u);
    expect(limit).toBeGreaterThan(-1);
    expect(limit).toBeLessThan(said.search(/ gave /u));
  });

  it('draws for and against alike, and says the campaign did not receive it', () => {
    show(fixtures.fundingDepth);
    const outside = screen.getByTestId('funding.outside');
    expect(within(outside).getByTestId('funding.outside-independent-support')).toBeDefined();
    expect(within(outside).getByTestId('funding.outside-independent-oppose')).toBeDefined();
    expect(outside.textContent).toContain('The campaign did not receive this money.');
    const fills = [...outside.querySelectorAll<HTMLElement>('[style*="width"]')].map(
      (bar) => bar.style.backgroundColor,
    );
    expect(new Set(fills.filter((each) => each !== '')).size).toBeLessThan(3);
  });

  it('has a row for each other campaign, and opens its period on the page', () => {
    const onSelectCycle = vi.fn();
    show(fixtures.fundingFourYears, { onSelectCycle });
    const [first] = within(screen.getByTestId('funding.history')).getAllByRole('button');
    if (first === undefined) throw new Error('no other campaign');
    fireEvent.click(first);
    fireEvent.click(screen.getByTestId('funding.calm-show-period'));
    expect(onSelectCycle).toHaveBeenCalledTimes(1);
  });

  it('opens a campaign of another filing system where the page can show it', () => {
    const onSelect = vi.fn();
    show(fixtures.fundingHistory, {
      scope: { value: 'federal', options: ['federal', 'WA'], onSelect },
    });
    fireEvent.click(screen.getByTestId('funding.calm-campaign-WA:2022'));
    fireEvent.click(screen.getByTestId('funding.calm-show-period'));
    expect(onSelect).toHaveBeenCalledWith('WA');
    // Where the page has no such filings, the sheet has no way to them.
    cleanup();
    show(fixtures.fundingHistory);
    fireEvent.click(screen.getByTestId('funding.calm-campaign-WA:2022'));
    expect(screen.queryByTestId('funding.calm-show-period')).toBeNull();
  });

  it('keeps how to read the figures behind one row', () => {
    show(fixtures.fundingReady);
    expect(times('It does not show why anyone voted as they did.')).toBe(1);
    fireEvent.click(screen.getByRole('button', { name: 'How to read these figures' }));
    expect(screen.getByTestId(SHEET).textContent).toMatch(/Individuals gave/u);
  });

  it('keeps the sentence of the total behind the row of the amounts', () => {
    show(fixtures.fundingReady);
    fireEvent.click(screen.getByRole('button', { name: 'More about these amounts' }));
    expect(screen.getByTestId(SHEET).textContent).toMatch(/campaign reported raising/u);
  });

  it.each(Object.entries(fixtures))('draws %s without a bare row', (_name, model) => {
    show(model);
    for (const button of screen.queryAllByRole('button')) {
      expect((button.getAttribute('aria-label') ?? button.textContent).trim()).not.toBe('');
    }
    for (const heading of screen.queryAllByRole('heading')) {
      expect(heading.textContent).not.toBe('');
    }
  });
});
