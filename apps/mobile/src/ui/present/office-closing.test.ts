import { createI18n } from '@citizenrun/shared';
import type { FilingStatus, OfficeSummary, TFunction } from '@citizenrun/shared';
import { createElement, Fragment } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { closingAhead } from './office-closing';
import { officeRowClosing } from './office-row-parts';
import { OFFICE_FIXTURES } from './office-summary.fixtures';
import { presentMapPlaceOffice } from './present-map-place-office';
import { presentMapSheetOffice } from './present-map-sheet-office';
import { presentOfficeCard } from './present-office-card';

// The closing text is pure; the parts that draw it load modules only a page or a phone can.
vi.mock('@/ui/components/flag', () => ({ Flag: (): null => null }));
vi.mock('@/ui/components/text', () => ({ Text: (): null => null }));

// The typed t accepts catalog keys only; the presenters pass each key as a plain string.
const t = createI18n().getFixedT('en') as unknown as TFunction;
const ZONE = 'America/New_York';
// Noon on Sunday, January 3, in New York.
const NOON = '2027-01-03T17:00:00.000Z';
const noop = (): void => undefined;

/** Filing closes on Thursday, January 7, at five in the afternoon. */
function office(filingStatus: FilingStatus, over: Partial<OfficeSummary> = {}): OfficeSummary {
  return {
    ...OFFICE_FIXTURES.known,
    filingStatus,
    filingOpens: null,
    filingDeadline: { date: '2027-01-07', time: '17:00', timezone: ZONE },
    ...over,
  };
}

/** Everything the app says of the office's filing, each from the presenter that draws it. */
function said(of: OfficeSummary, now = NOON) {
  const ctx = { locale: 'en', now: new Date(now) };
  const row = officeRowClosing(of, t, ctx);
  const sheet = presentMapSheetOffice(of, t, ctx).deadline;
  const card = presentOfficeCard(
    {
      office: of,
      href: `/office/${of.slug}`,
      actions: {
        runState: 'idle',
        runUnavailable: null,
        following: false,
        bookmarked: false,
        onRun: noop,
        onToggleFollow: noop,
        onToggleBookmark: noop,
      },
      itemKey: `office:${of.id}`,
    },
    { element: createElement(Fragment), altText: 'A fixture canvas.' },
    t,
    ctx,
    {
      reason: 'Near you',
      viewerIssueIds: [],
      onOpenSources: noop,
      onOpenEffort: noop,
      testID: 'probe.card',
    },
  );
  expect(sheet === null ? null : [sheet.flagLabel, sheet.text]).toEqual(
    of.filingStatus === 'no_election' ? null : [row.flagLabel, row.text],
  );
  return {
    flag: row.flagLabel,
    row: row.text,
    card: card.closingLine,
    map: presentMapPlaceOffice(of, of.jurisdiction.name, t, ctx).deadline,
  };
}

describe('what the app says of filing, by the server’s status', () => {
  it('open: the days to file, and the closing day with its hour', () => {
    expect(said(office('open'))).toEqual({
      flag: '4 days to file',
      row: 'Closes Thu, Jan 7 at 5:00 pm Eastern',
      card: 'Filing closes Thu, Jan 7 at 5:00 pm Eastern. Confirm with your election office.',
      map: {
        flagLabel: '4 days to file',
        text: 'closes Jan\u00a07 at 5:00 pm Eastern',
        inline: true,
      },
    });
  });

  it('not open yet: the day it opens where that is known, and no count of days to file', () => {
    const words = said(office('not_open_yet', { filingOpens: '2027-01-05' }));
    expect(words).toMatchObject({
      flag: null,
      row: 'Opens Tue, Jan 5',
      card: 'Filing opens Tue, Jan 5. Confirm with your election office.',
      map: { flagLabel: null, text: 'opens Jan\u00a05' },
    });
  });

  it('not open yet with no day known, and an opening nobody knows: the closing day alone', () => {
    // An older server sends the status and no opening day.
    for (const status of ['not_open_yet', 'opens_not_known'] as const) {
      const words = said(office(status));
      expect(words, status).toMatchObject({
        flag: null,
        row: 'Closes Thu, Jan 7 at 5:00 pm Eastern',
        card: 'Filing closes Thu, Jan 7 at 5:00 pm Eastern. Confirm with your election office.',
        map: { flagLabel: null, text: 'closes Jan\u00a07 at 5:00 pm Eastern' },
      });
    }
  });

  it('a date nobody knows, no election, and closed', () => {
    expect(said(office('dates_not_known', { filingDeadline: null }))).toMatchObject({
      flag: null,
      row: 'Filing deadline not known yet',
      card: 'Filing deadline not known yet. Confirm with your election office.',
      map: null,
    });
    expect(said(office('no_election', { filingDeadline: null, nextElection: null }))).toMatchObject(
      {
        flag: null,
        row: 'Next election not known yet',
        card: 'Next election not known yet.',
        map: null,
      },
    );
    expect(said(office('closed'))).toMatchObject({
      flag: null,
      row: 'Closed Thu, Jan 7',
      card: 'Filing closed Thu, Jan 7.',
    });
  });

  it('a law that sets no opening: the server says open, and the days count', () => {
    // `open` with no opening day is what the server sends for it.
    expect(said(office('open', { filingOpens: null })).flag).toBe('4 days to file');
  });
});

describe('an answer that is older than the clock', () => {
  it('opens on its day in the office’s zone', () => {
    const of = office('not_open_yet', { filingOpens: '2027-01-05' });
    expect(said(of, '2027-01-05T04:59:59.000Z')).toMatchObject({
      flag: null,
      row: 'Opens Tue, Jan 5',
    });
    expect(said(of, '2027-01-05T05:00:00.000Z')).toMatchObject({
      flag: '2 days to file',
      row: 'Closes Thu, Jan 7 at 5:00 pm Eastern',
    });
  });

  it('closes at its hour, whatever its status was', () => {
    for (const status of ['open', 'not_open_yet', 'opens_not_known'] as const) {
      const of = office(status);
      expect(said(of, '2027-01-07T21:59:59.000Z').row, status).toMatch(/^Closes/u);
      expect(said(of, '2027-01-07T22:00:00.000Z'), status).toMatchObject({
        flag: null,
        row: 'Closed Thu, Jan 7',
      });
    }
  });

  it('stays open through the last minute of a day with no hour', () => {
    const of = office('open', {
      filingDeadline: { date: '2027-01-07', time: null, timezone: ZONE },
    });
    expect(said(of, '2027-01-08T04:59:59.000Z').row).toBe('Closes Thu, Jan 7, hour not known');
    expect(said(of, '2027-01-08T05:00:00.000Z').row).toBe('Closed Thu, Jan 7');
  });
});

describe('closingAhead', () => {
  it('a closing day to come can be named, open or not', () => {
    const at = new Date(NOON);
    expect(closingAhead(office('open'), at)).toBe(true);
    expect(closingAhead(office('not_open_yet', { filingOpens: '2027-01-05' }), at)).toBe(true);
    expect(closingAhead(office('opens_not_known'), at)).toBe(true);
    expect(closingAhead(office('closed'), at)).toBe(false);
    expect(closingAhead(office('dates_not_known', { filingDeadline: null }), at)).toBe(false);
    expect(closingAhead(office('open'), new Date('2027-01-07T22:00:00.000Z'))).toBe(false);
  });
});
