import { loadRecordCatalogs } from '@citizenrun/shared';
import { cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { renderWithProviders, setViewport } from '@/test/render';

import { RecordSectionBlock } from '../screens/record-section-screen';
import * as fixtures from '../view-models/record-section.fixtures';
import type { RecordSectionModel } from '../view-models/record-section.types';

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

function show(model: RecordSectionModel, [width, height] = [390, 844] as const): void {
  setViewport(width, height);
  renderWithProviders(<RecordSectionBlock model={model} folded={true} />);
}

describe('the votes behind their row on a person page', () => {
  it('has a row for each topic and nothing the record says in a sentence', () => {
    show(fixtures.recordVotesBoth);
    const row = screen.getByTestId('record.topic-row-0');
    expect(row.textContent).toMatch(/Fixture topic A/u);
    expect(row.textContent).toMatch(/votes?/u);
    expect(screen.queryByText(/votes on the side of/u)).toBeNull();
    expect(screen.queryByText(/Of the \d+ measures counted/u)).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Record' })).toBeNull();
  });

  it('keeps every sentence of a topic behind its row', () => {
    show(fixtures.recordVotesBoth);
    fireEvent.click(screen.getByTestId('record.topic-row-0'));
    const sheet = screen.getByTestId('record.topic-sheet');
    expect(within(sheet).getByRole('heading', { name: 'Fixture topic A' })).toBeDefined();
    expect(within(sheet).getByRole('link', { name: /See \d+ listed votes?/u })).toBeDefined();
    expect(sheet.textContent).toMatch(/fixture program A/u);
  });

  it('shows three of the newest votes and the way to all of them', () => {
    show(fixtures.recordVotesNoTopic);
    expect(screen.getByTestId('record.all-votes-row-2')).toBeDefined();
    expect(screen.queryByTestId('record.all-votes-row-3')).toBeNull();
    expect(screen.getByRole('link', { name: 'See more votes' })).toBeDefined();
  });

  it('opens a vote with its motion, its result and its links', () => {
    show(fixtures.recordVotesNoTopic);
    fireEvent.click(screen.getByTestId('record.all-votes-row-0'));
    const sheet = screen.getByTestId('record.all-votes-detail');
    expect(sheet.textContent).toContain('Motion: Approve the contract');
    expect(within(sheet).getByRole('link', { name: 'The measure' })).toBeDefined();
  });

  it('opens what the counts are of', () => {
    show(fixtures.recordVotesBoth);
    fireEvent.click(screen.getByTestId('record.about'));
    expect(screen.getByTestId('record.about-sheet').textContent).toMatch(/counted by topic, of/u);
  });

  it('has committees and attendance behind a row beside votes', () => {
    show(fixtures.recordCommittees);
    expect(screen.queryByText(/^Chair, /u)).toBeNull();
    fireEvent.click(screen.getByTestId('record.detail-service'));
    expect(screen.getByTestId('record.detail-sheet').textContent).toMatch(/Chair, /u);
  });

  it('has the acts of an office without votes in the open', () => {
    show(fixtures.recordExecutiveGovernor);
    expect(screen.getAllByText(/signed into law/u)[0]).toBeDefined();
    expect(screen.queryByText('By topic')).toBeNull();
  });

  it('keeps the one sentence of a record that cannot be read', () => {
    show(fixtures.recordDocumentsOnly);
    expect(screen.getByText('This body publishes votes only as documents.')).toBeDefined();
  });

  it('asks again where the answer failed, with no second heading', () => {
    show(fixtures.recordError);
    expect(screen.getByRole('button', { name: 'Try again' })).toBeDefined();
    expect(screen.queryByRole('heading', { name: 'Record' })).toBeNull();
  });
});
