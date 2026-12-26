import { createI18n } from '@citizenrun/shared';
import type { FieldMeta, OfficeDetail, TFunction, WinPath } from '@citizenrun/shared';
import { FakeClock } from '@citizenrun/shared/testing';
import { describe, expect, it, vi } from 'vitest';

import {
  fixtureWinLineCivic,
  fixtureWinLineMoneyRecord,
  fixtureWinLineNotKnown,
  fixtureWinPathAllKnown,
  fixtureWinPathSomeUnknown,
  fixtureWinPathSwitchedOff,
} from '@/lib/view-models/__fixtures__/civic';
import { winFactsOf, winLineOf } from '@/lib/view-models/win';
import type { WinPartKey } from '@/lib/view-models/win.types';

import { presentWinLine, presentWinPath, recordSentences } from './present-win';
import type { WinPathBind } from './present-win';

// The typed t accepts catalog keys only; the presenter passes each key as a plain string.
const t = createI18n().getFixedT('en') as unknown as TFunction;
const ctx = { locale: 'en', now: new FakeClock('2026-11-15T17:00:00.000Z').now() };

type WinOffice = Pick<OfficeDetail, 'winPath' | 'fieldMeta' | 'seats' | 'seatsKnown' | 'title'>;

// Every page here is invented: the filing page of Fixture Wren County.
const DEADLINE_PROOF: FieldMeta = {
  sourceUrl: 'https://wrencounty.example/elections/filing',
  quote: 'Filing closes at 5:00 pm on November 27.',
  confidence: 'high',
  checkedAt: '2026-11-09T15:00:00.000Z',
  ruleCitation: null,
  asOf: '2026-11-09',
  stale: false,
  secondSourceUrl: null,
  conflict: null,
};

function office(winPath: WinPath, deadline: FieldMeta = DEADLINE_PROOF): WinOffice {
  return {
    winPath,
    fieldMeta: { filingDeadline: deadline },
    seats: 1,
    seatsKnown: true,
    title: 'County Treasurer',
  };
}

const onTogglePart = vi.fn<(key: WinPartKey) => void>();
const onOpenLink = vi.fn<(url: string) => void>();
const onReport = vi.fn<() => void>();
const onClose = vi.fn<() => void>();

function bind(over: Partial<WinPathBind> = {}): WinPathBind {
  return {
    title: 'What it takes to win',
    openPart: null,
    onTogglePart,
    onOpenLink,
    proof: { onReport, onClose },
    testID: 'office.win-path',
    ...over,
  };
}

function present(
  winPath: WinPath,
  over: Partial<WinPathBind> = {},
  deadline?: FieldMeta,
): ReturnType<typeof presentWinPath> {
  return presentWinPath(winFactsOf(office(winPath, deadline)), t, ctx, bind(over));
}

function partOf(
  props: ReturnType<typeof presentWinPath>,
  key: WinPartKey,
): ReturnType<typeof presentWinPath>['parts'][number] {
  const part = props.parts.find((each) => each.key === key);
  if (part === undefined) {
    throw new Error(`no ${key} part`);
  }
  return part;
}

const RAISED =
  'Carol Wynn raised $152,000 for the 2025-26 race, the largest share from individuals who gave more than $200; winners here usually raise about $98,000.';

describe('presentWinPath', () => {
  it('the headline with each sentence’s proof', () => {
    const props = present(fixtureWinPathAllKnown);
    expect(props.title).toBe('What it takes to win');
    expect(props.testID).toBe('office.win-path');
    expect(props.onOpenLink).toBe(onOpenLink);
    // The result and the deadline are the first words of a row right under it, so they stand there.
    expect(props.headline.map((sentence) => sentence.text)).toEqual([
      RAISED,
      'On Property taxes, Carol Wynn has 7 recorded votes, most recently yes on Res. 2026-31.',
    ]);
    const [money, record] = props.headline;
    // The money carries the page it was read on and the day it was checked.
    expect(money?.proof).toMatchObject({
      label: 'Money',
      sources: [
        {
          url: 'https://example.test/fixture-state-finance/carol-wynn',
          quote: null,
          value: null,
        },
      ],
      confidence: null,
      onReport,
      onClose,
    });
    // The record sentence names a vote with its own link and no day it was checked: no sheet.
    expect(record?.proof).toBeNull();
    // Each keeps its proof in its row. The deadline has the office's full one: its quote and its confidence.
    expect(partOf(props, 'last_result').proof?.sources[0]).toMatchObject({
      publisher: 'example.test',
      url: 'https://example.test/fixture-results-2024',
      checked: 'Checked Nov 9, 2026',
    });
    expect(partOf(props, 'ballot').proof).toMatchObject({
      label: 'To get on the ballot',
      value: 'File by 5:00 pm Eastern on November 27, 2026.',
      confidence: 'High confidence',
      sources: [
        {
          publisher: 'wrencounty.example',
          quote: 'Filing closes at 5:00 pm on November 27.',
          checked: 'Checked Nov 9, 2026',
        },
      ],
    });
  });

  it('the headline leaves out a part that is switched off', () => {
    const props = present(fixtureWinPathSwitchedOff);
    // What is left stands in the rows alone.
    expect(props.headline).toEqual([]);
    expect(props.parts.map((part) => part.key)).toEqual(['last_result', 'votes_to_win', 'ballot']);
  });

  it('no sentence stands twice at first sight', () => {
    for (const path of [fixtureWinPathAllKnown, fixtureWinPathSwitchedOff]) {
      const { headline, parts } = present(path);
      const said = [...headline.map(({ text }) => text), ...parts.map(({ summary }) => summary)];
      expect(new Set(said).size).toBe(said.length);
    }
  });

  it('a known part', () => {
    const props = present(fixtureWinPathAllKnown);
    expect(props.parts.map((part) => [part.key, part.label])).toEqual([
      ['last_result', 'Last time'],
      ['votes_to_win', 'To win'],
      ['money', 'Money'],
      ['record', 'On your issues'],
      ['ballot', 'To get on the ballot'],
    ]);
    // The first sentence is what the part says at a glance; the rest are its detail.
    const result = partOf(props, 'last_result');
    expect(result).toMatchObject({
      summary: 'Won by 1,903 votes (5.5 points) in 2024.',
      details: ['31.0% of registered voters cast a ballot in this race.'],
      links: [],
      unknown: null,
      mark: null,
      open: false,
    });
    expect(result.proof?.sources[0]?.publisher).toBe('example.test');
    const votes = partOf(props, 'votes_to_win');
    expect(votes.summary).toBe('About 2,100 votes should win it next time (1,050 to 3,150).');
    expect(votes.details).toEqual(['Ease 64 of 100 (medium confidence).']);
    const money = partOf(props, 'money');
    expect(money.summary).toBe('Carol Wynn raised $152,000 for the 2025-26 race.');
    expect(money.details).toContain('$21,000 came from donors who gave $200 or less.');
    expect(money.details.at(-1)).toBe(
      'Winners of this office usually raise about $98,000 (median of 23 winners, 2021-22 and 2017-18).',
    );
    // The record's links are named by the measure each belongs to, with the page's host.
    const record = partOf(props, 'record');
    expect(record.summary).toBe('Carol Wynn has 7 recorded votes on Property taxes.');
    expect(record.links).toEqual([
      {
        label: 'Res. 2026-31',
        url: 'https://wrencounty.example/board/roll-calls/res.-2026-31',
        host: 'wrencounty.example',
      },
      {
        label: 'Res. 2026-18',
        url: 'https://wrencounty.example/board/roll-calls/res.-2026-18',
        host: 'wrencounty.example',
      },
      {
        label: 'Res. 2026-07',
        url: 'https://wrencounty.example/board/roll-calls/res.-2026-07',
        host: 'wrencounty.example',
      },
    ]);
    expect(record.proof).toBeNull();
    const ballot = partOf(props, 'ballot');
    expect(ballot.summary).toBe('File by 5:00 pm Eastern on November 27, 2026.');
    expect(ballot.details).toEqual([
      'The filing fee is $50.',
      'You need 25 signatures.',
      'Every step, form and deadline is in the run plan.',
    ]);
  });

  it('the open part is the one the page names, and a toggle names its part', () => {
    const props = present(fixtureWinPathAllKnown, { openPart: 'money' });
    expect(props.parts.filter((part) => part.open).map((part) => part.key)).toEqual(['money']);
    onTogglePart.mockClear();
    partOf(props, 'ballot').onToggle();
    expect(onTogglePart).toHaveBeenCalledExactlyOnceWith('ballot');
  });

  it('an unknown part says where we look', () => {
    const props = present(fixtureWinPathSomeUnknown, { openPart: 'money' });
    expect(partOf(props, 'money')).toMatchObject({
      label: 'Money',
      summary: null,
      details: [],
      links: [],
      unknown: {
        text: 'not known yet',
        whereWeLook: {
          label: 'example.test',
          url: 'https://example.test/fixture-state-finance/search',
        },
      },
      mark: null,
      proof: null,
      // Nothing to open: an unknown part stays closed whatever the page names.
      open: false,
    });
    expect(partOf(props, 'record').unknown).toEqual({
      text: 'not known yet',
      whereWeLook: {
        label: 'wrencounty.example',
        url: 'https://wrencounty.example/board/minutes',
      },
    });
    // With no page to name, the tag stands alone.
    const nowhere: WinPath = {
      ...fixtureWinPathSomeUnknown,
      money: { ...fixtureWinPathSomeUnknown.money, checkUrl: null },
    };
    expect(partOf(present(nowhere), 'money').unknown).toEqual({
      text: 'not known yet',
      whereWeLook: null,
    });
  });

  it('a part with no sentence this build can say is unknown, never blank and never an id', () => {
    // Known to the API, with nothing the templates word: a result that is neither unopposed nor a margin.
    const general = fixtureWinPathAllKnown.result.general;
    if (general === null) {
      throw new Error('the fixture has a general result');
    }
    const silent: WinPath = {
      ...fixtureWinPathAllKnown,
      result: {
        ...fixtureWinPathAllKnown.result,
        general: { ...general, marginVotes: null, marginPoints: null },
        turnout: null,
      },
    };
    const result = partOf(present(silent), 'last_result');
    expect(result.summary).toBeNull();
    expect(result.unknown).toEqual({ text: 'not known yet', whereWeLook: null });
    expect(result.proof).toBeNull();
    for (const part of present(fixtureWinPathAllKnown).parts) {
      for (const sentence of [part.label, part.summary ?? '', ...part.details]) {
        expect(sentence).not.toMatch(/winPath\.|win\.label|\{\{/);
      }
    }
  });

  it('marks pass through', () => {
    // Past its freshness target: the deadline's own proof says so.
    const stale = partOf(
      present(fixtureWinPathAllKnown, {}, { ...DEADLINE_PROOF, stale: true }),
      'ballot',
    );
    expect(stale.mark).toEqual({ kind: 'stale', text: 'Last confirmed Nov 9.' });
    expect(stale.proof?.sources[0]?.checked).toBe(
      'Last confirmed Nov 9, 2026, not confirmed since',
    );
    // A second source disagrees on the deadline: each is named in the sheet.
    const disputed = partOf(
      present(
        fixtureWinPathAllKnown,
        {},
        {
          ...DEADLINE_PROOF,
          conflict: [
            {
              value: '2026-11-30',
              sourceUrl: 'https://clerk.zz.example/calendar',
              checkedAt: '2026-11-08T15:00:00.000Z',
            },
          ],
        },
      ),
      'ballot',
    );
    expect(disputed.mark).toEqual({ kind: 'disputed', text: 'Sources differ.' });
    expect(disputed.proof?.sources).toHaveLength(2);
    // A result two official sources disagree on carries no proof of its own: the mark still says so.
    const result = partOf(
      present({
        ...fixtureWinPathAllKnown,
        result: { ...fixtureWinPathAllKnown.result, conflict: true },
      }),
      'last_result',
    );
    expect(result.mark).toEqual({ kind: 'disputed', text: 'Sources differ.' });
    expect(partOf(present(fixtureWinPathAllKnown), 'ballot').mark).toBeNull();
  });
});

describe('recordSentences', () => {
  it('says the record part’s sentences of one person and topic, and nothing of another part', () => {
    const [topic] = fixtureWinPathAllKnown.record.topics;
    if (topic === undefined) {
      throw new Error('the fixture has a topic');
    }
    expect(recordSentences('Carol Wynn', topic, t, 'en')).toEqual([
      'Carol Wynn has 7 recorded votes on Property taxes.',
      'Voted yes on Res. 2026-31, "A fixture board resolution", on September 15, 2026.',
    ]);
    // With no name to say it of, the count is left out.
    expect(recordSentences(null, topic, t, 'en')).toEqual([
      'Voted yes on Res. 2026-31, "A fixture board resolution", on September 15, 2026.',
    ]);
  });
});

describe('presentWinLine', () => {
  it('the win line joins sentences', () => {
    expect(presentWinLine(winLineOf({ winLine: fixtureWinLineCivic, seats: 1 }), t, 'en')).toBe(
      'Unopposed in 2024 · 31.0% turnout · About 2,100 votes to win · File by November 27, 2026 · $50 fee · 0 signatures',
    );
  });

  it('the money and record clauses stand where the API sends them', () => {
    expect(
      presentWinLine(winLineOf({ winLine: fixtureWinLineMoneyRecord, seats: 1 }), t, 'en'),
    ).toBe(
      'Unopposed in 2024 · 31.0% turnout · About 2,100 votes to win · Dana Okafor raised $152,000 (winners: about $98,000) · Voted yes on Fixture Ord. 2026-14 (Housing costs) · File by November 27, 2026 · $50 fee · 0 signatures',
    );
  });

  it('a line that says nothing is null', () => {
    expect(presentWinLine(winLineOf({ winLine: fixtureWinLineNotKnown, seats: 1 }), t, 'en')).toBe(
      null,
    );
    expect(presentWinLine(null, t, 'en')).toBeNull();
  });
});
