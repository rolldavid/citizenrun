import type { PersonPosition } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import {
  fixtureCampaignLinks,
  fixturePositionModel,
  fixturePositionTemplate,
  officeSummaryWinLineMoneyRecord,
} from './__fixtures__/civic';
import { positionsOf, supportLinksOf, winLineOf } from './win';

// The one mapper from the API's win line, positions and campaign links.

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

describe('winLineOf', () => {
  it("a holder's money and record never reach the line of the office", () => {
    const sent = officeSummaryWinLineMoneyRecord.winLine;
    expect(sent.money).not.toBeNull();
    expect(sent.record).not.toBeNull();
    const { result, turnout, votes, ballot } = sent;
    expect(winLineOf(officeSummaryWinLineMoneyRecord)).toEqual({ result, turnout, votes, ballot });
    // Where the answer holds nothing else, the office has no line.
    const alone = { ...sent, result: null, turnout: null, votes: null, ballot: null };
    expect(winLineOf({ winLine: alone })).toBeNull();
  });

  it('a line with nothing in it is none', () => {
    expect(
      winLineOf({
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
