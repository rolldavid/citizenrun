import type { FieldMeta, OfficeDetail, PersonPosition, WinPath } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import {
  fixtureCampaignLinks,
  fixtureFinanceReports,
  fixturePositionModel,
  fixturePositionTemplate,
  fixtureWinPathAllKnown,
  fixtureWinPathSomeUnknown,
  fixtureWinPathSwitchedOff,
  officeSummaryWinLine,
  officeSummaryWinLineMoneyRecord,
} from './__fixtures__/civic';
import {
  positionsOf,
  runDepthOf,
  supportLinksOf,
  winFactsOf,
  winHeadlineOf,
  winLineOf,
  winPartsOf,
} from './win';

// The one mapper from the API's win path, win line, positions, reports and campaign links.

type WinOffice = Pick<
  OfficeDetail,
  'winPath' | 'fieldMeta' | 'seats' | 'seatsKnown' | 'title' | 'financeReports'
>;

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

/** The fixture treasurer's office as far as the win mapper reads it. */
function office(winPath: WinPath, over: Partial<WinOffice> = {}): WinOffice {
  return {
    winPath,
    fieldMeta: { filingDeadline: DEADLINE_PROOF },
    seats: 1,
    seatsKnown: true,
    title: 'County Treasurer',
    financeReports: [],
    ...over,
  };
}

const ALL_KNOWN = office(fixtureWinPathAllKnown);
const SOME_UNKNOWN = office(fixtureWinPathSomeUnknown);
const SWITCHED_OFF = office(fixtureWinPathSwitchedOff);

/** The win path with one part's status changed. */
function withStatus(path: WinPath, key: keyof WinPath, status: 'not_shown'): WinPath {
  return { ...path, [key]: { ...path[key], status } };
}

const BASIS = { votes: 2, bills: 0, statements: 0 };

function model(issueId: string): PersonPosition {
  return fixturePositionModel({
    slug: 'fixture-person',
    issueId,
    topicName: `Topic ${issueId}`,
    sentence: 'A fixture sentence.',
    quote: 'Fixture words.',
    basis: BASIS,
  });
}

function template(issueId: string, basis = BASIS): PersonPosition {
  return fixturePositionTemplate({
    slug: 'fixture-person',
    issueId,
    topicName: `Topic ${issueId}`,
    quote: null,
    basis,
  });
}

describe('winPartsOf', () => {
  it('off parts are dropped', () => {
    const parts = winPartsOf(SWITCHED_OFF);
    expect(parts.map((part) => part.key)).toEqual(['last_result', 'votes_to_win', 'ballot']);
    // Switched off is not unknown: no part is turned into "not known yet".
    expect(parts.every((part) => part.state === 'known')).toBe(true);
  });

  it("parts keep the API's order", () => {
    const parts = winPartsOf(ALL_KNOWN);
    expect(parts.map((part) => part.key)).toEqual([
      'last_result',
      'votes_to_win',
      'money',
      'record',
      'ballot',
    ]);
    expect(parts[2]?.facts).toBe(fixtureWinPathAllKnown.money);
    expect(parts[0]?.source).toEqual({
      sourceUrl: fixtureWinPathAllKnown.result.general?.sourceUrl,
      checkedAt: fixtureWinPathAllKnown.result.general?.checkedAt,
    });
  });

  it('an unknown part carries where we look', () => {
    const parts = winPartsOf(SOME_UNKNOWN);
    const money = parts.find((part) => part.key === 'money');
    const record = parts.find((part) => part.key === 'record');
    expect(money?.state).toBe('unknown');
    expect(money?.whereWeLook).toBe('https://example.test/fixture-state-finance/search');
    expect(record?.state).toBe('unknown');
    expect(record?.whereWeLook).toBe('https://wrencounty.example/board/minutes');
  });

  it("the record part links each newest item's page once", () => {
    const record = winPartsOf(ALL_KNOWN).find((part) => part.key === 'record');
    expect(record?.links).toHaveLength(3);
    expect(record?.links[0]).toEqual({
      url: 'https://wrencounty.example/board/roll-calls/res.-2026-31',
      host: 'wrencounty.example',
    });
  });

  it("the ballot part carries the deadline's full proof, its age included", () => {
    const staleOffice = office(fixtureWinPathAllKnown, {
      fieldMeta: { filingDeadline: { ...DEADLINE_PROOF, stale: true } },
    });
    const stale = winPartsOf(staleOffice).find((part) => part.key === 'ballot');
    expect(stale?.proof?.stale).toBe(true);
    const fresh = winPartsOf(ALL_KNOWN).find((part) => part.key === 'ballot');
    expect(fresh?.proof?.stale).toBe(false);
  });
});

describe('winHeadlineOf', () => {
  it("names the four parts of a full headline, in L-win-path's order", () => {
    const headline = winHeadlineOf(ALL_KNOWN);
    expect(headline.map((entry) => entry.key)).toEqual([
      'last_result',
      'money',
      'record',
      'ballot',
    ]);
  });

  it('the headline leaves out an off part', () => {
    const headline = winHeadlineOf(SWITCHED_OFF);
    expect(headline.map((entry) => entry.key)).toEqual(['last_result', 'ballot']);
    const noBallot = office(withStatus(fixtureWinPathSwitchedOff, 'ballot', 'not_shown'));
    expect(winHeadlineOf(noBallot).map((entry) => entry.key)).toEqual(['last_result']);
  });

  it('a headline sentence carries its part source', () => {
    const [result, money] = winHeadlineOf(ALL_KNOWN);
    expect(result?.source?.sourceUrl).toBe(fixtureWinPathAllKnown.result.general?.sourceUrl);
    expect(money?.source?.sourceUrl).toBe(fixtureWinPathAllKnown.money.holders[0]?.proof.sourceUrl);
  });

  it('the record of the holder on the issue holds the Impact panel, null while not shown', () => {
    const known = winFactsOf(ALL_KNOWN);
    expect(known.holderRecord?.map((topic) => topic.issueId)).toEqual([
      'property-taxes',
      'rent-housing',
      'corporate-subsidies',
    ]);
    expect(winFactsOf(SWITCHED_OFF).holderRecord).toBeNull();
  });
});

describe('winLineOf', () => {
  it("a holder's money and record never reach the line of the office", () => {
    const sent = officeSummaryWinLineMoneyRecord.winLine;
    expect(sent.money).not.toBeNull();
    expect(sent.record).not.toBeNull();
    const view = winLineOf(officeSummaryWinLineMoneyRecord);
    expect(view?.line).toEqual({ ...sent, money: null, record: null });
    // Where the answer holds nothing else, the office has no line.
    const alone = { ...sent, result: null, turnout: null, votes: null, ballot: null };
    expect(winLineOf({ seats: 1, winLine: alone })).toBeNull();
  });

  it('a line with nothing in it is none', () => {
    expect(
      winLineOf({
        seats: 1,
        winLine: {
          result: null,
          turnout: null,
          votes: null,
          ballot: null,
          money: null,
          record: null,
          notKnown: ['result', 'votes', 'ballot', 'money', 'record'],
        },
      }),
    ).toBeNull();
  });
});

describe('positionsOf', () => {
  const VIEWER = [
    { issueId: 'b', starred: false },
    { issueId: 'c', starred: true },
    { issueId: 'a', starred: false },
  ];

  it("positions on the viewer's issues, starred first", () => {
    const list = [model('a'), model('b'), model('c'), model('other')];
    const issues = [
      { id: 'a', sort: 1 },
      { id: 'b', sort: 2 },
      { id: 'c', sort: 9 },
    ];
    const views = positionsOf(list, VIEWER, issues);
    expect(views?.map((view) => view.issueId)).toEqual(['c', 'a', 'b']);
    expect(views?.map((view) => view.starred)).toEqual([true, false, false]);
    // With no issue order, the viewer's own order follows the starred.
    expect(positionsOf(list, VIEWER)?.map((view) => view.issueId)).toEqual(['c', 'b', 'a']);
  });

  it('an issue with no summary is left out', () => {
    const empty = template('b', { votes: 0, bills: 0, statements: 0 });
    expect(positionsOf([model('a'), empty], VIEWER)?.map((view) => view.issueId)).toEqual(['a']);
    expect(positionsOf(null, VIEWER)).toBeNull();
    expect(positionsOf([], VIEWER)).toEqual([]);
  });

  it('template and model summaries map alike', () => {
    const [byModel] = positionsOf([model('a')], VIEWER) ?? [];
    const [byRule] = positionsOf([template('a')], VIEWER) ?? [];
    expect(byModel?.method).toBe('model');
    expect(byModel?.summary?.sentences[0]?.text).toBe('A fixture sentence.');
    expect(byModel?.generatedAt).not.toBeNull();
    expect(byRule?.method).toBe('template');
    expect(byRule?.summary).toBeNull();
    expect(byRule?.generatedAt).toBeNull();
    // Both carry the facts, the basis and the record's page in the same frame.
    for (const view of [byModel, byRule]) {
      expect(view?.facts.latest?.identifier).toBe('Fixture Ord. 2026-14');
      expect(view?.basis).toEqual(BASIS);
      expect(view?.recordHref).toBe('/c/fixture-person/record/a');
    }
    expect(byModel?.quotes).toEqual([
      { text: 'Fixture words.', sourceUrl: 'https://example.test/fixture-words/fixture-person' },
    ]);
  });

  it('signed out, the issues the API chose stay in its order', () => {
    const views = positionsOf([model('b'), model('a')], []);
    expect(views?.map((view) => view.issueId)).toEqual(['b', 'a']);
  });
});

describe('runDepthOf', () => {
  it("run steps stay unsent, and the reports keep the API's due order", () => {
    const run = runDepthOf(
      office(fixtureWinPathAllKnown, { financeReports: fixtureFinanceReports }),
    );
    // The API sends no ballot-access steps on an office: never made up from a template here.
    expect(run.steps).toBeNull();
    expect(run.runPlanHref).toBe('/office/county-treasurer-wren/run');
    expect(run.afterFiling?.map((report) => report.dueOn)).toEqual(['2027-01-31', '2027-03-29']);
    expect(run.afterFiling?.[0]?.disputed).toBe(false);
  });

  it('no report known stays null and is never said to be none due', () => {
    expect(runDepthOf(ALL_KNOWN).afterFiling).toBeNull();
    const [first] = fixtureFinanceReports;
    if (first === undefined) throw new Error('expected a report');
    const disputed = office(fixtureWinPathAllKnown, {
      financeReports: [{ ...first, calendarAgrees: false }],
    });
    expect(runDepthOf(disputed).afterFiling?.[0]?.disputed).toBe(true);
  });
});

describe('supportLinksOf', () => {
  it("a campaign's site, donation and volunteer pages, each with its source", () => {
    const dana = {
      campaignLinks: fixtureCampaignLinks('dana-okafor', ['website', 'donate', 'volunteer']),
    };
    const luis = { campaignLinks: fixtureCampaignLinks('luis-marrero', ['website']) };
    expect(supportLinksOf(dana)).toMatchObject({
      site: { url: 'https://example.test/fixture-campaign/dana-okafor', host: 'example.test' },
      donate: { url: 'https://example.test/fixture-campaign/dana-okafor/donate' },
      volunteer: { url: 'https://example.test/fixture-campaign/dana-okafor/volunteer' },
    });
    expect(supportLinksOf(luis)).toMatchObject({ donate: null, volunteer: null });
    expect(supportLinksOf(dana)?.site?.sourceUrl).toBe(
      'https://example.test/fixture-state-finance/dana-okafor',
    );
  });

  it('a campaign with no link an app may open has none', () => {
    expect(supportLinksOf({ campaignLinks: [] })).toBeNull();
    const [link] = fixtureCampaignLinks('fixture', ['donate']);
    if (link === undefined) throw new Error('expected a link');
    expect(supportLinksOf({ campaignLinks: [{ ...link, url: 'http://example.test/x' }] })).toBe(
      null,
    );
  });
});
