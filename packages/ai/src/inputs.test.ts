// TEST-records-ai-inputs (INV-72): a label, screen, tag or own-words request is built only from a
// measure's own words, a matter's title and text, or a page's own text; no field of its inputs can
// hold a person's vote, party, tally, sponsor or name.
import { describe, expect, expectTypeOf, it } from 'vitest';
import { AI_MODEL } from './config.ts';
import {
  LabelMeasureInputSchema,
  ScreenItemInputSchema,
  buildIssueScreenRequest,
  buildLabelARequest,
  buildLabelBRequest,
  toLabelMeasureInput,
  toScreenItemInput,
} from './labels.ts';
import type { LabelMeasureInput, ScreenItemInput } from './labels.ts';
import { toMessageParams } from './messages.ts';
import { OwnWordsInputSchema, buildOwnWordsRequest, toOwnWordsInput } from './own-words.ts';
import type { OwnWordsInput } from './own-words.ts';
import { LABEL_RULES_V1 } from './prompts/label-v1.ts';
import { SCREEN_ISSUE_LINES } from './prompts/screen-issues.ts';
import { SCREEN_RULES_V1 } from './prompts/screen-v1.ts';
import {
  TagOnlyInputSchema,
  buildTagOnlyRequest,
  tagOnlyCustomId,
  toTagOnlyInput,
} from './tag-only.ts';
import type { TagOnlyInput } from './tag-only.ts';

const MARKER = 'MARKER-7f3c';
const PERSON_KEY = /vote|party|tally|sponsor|member|yea|nay|person|voter|name/i;

/** A made-up measure version and page, beside the facts about people no request may carry. */
const FIXTURE_CONTEXT: Readonly<Record<string, unknown>> = {
  body: 'us-house',
  identifier: 'H.R. 1834',
  title: 'Fixture Aid Act',
  versionCode: 'ih',
  basis: 'whole',
  text: 'SEC. 1. No funds may be used for fixture assistance.',
  subjects: ['Fixture subject'],
  excerpt: 'SEC. 1. No funds may be used.',
  pageUrl: 'https://fixture.example.test/issues',
  retrieved: '2026-11-20',
  sponsor: MARKER,
  cosponsors: [MARKER],
  yea: MARKER,
  nay: MARKER,
  tallies: { yea: MARKER, nay: MARKER },
  party_tallies: { fixture: MARKER },
  voter_names: [MARKER],
  member_votes: [{ name: MARKER, vote: MARKER, party: MARKER }],
  party: MARKER,
  name: MARKER,
};

describe('label and own-words inputs', () => {
  it('input types hold no person field', () => {
    expectTypeOf<keyof LabelMeasureInput>().toEqualTypeOf<
      'body' | 'identifier' | 'title' | 'versionCode' | 'basis' | 'text'
    >();
    expectTypeOf<keyof ScreenItemInput>().toEqualTypeOf<
      'n' | 'body' | 'identifier' | 'title' | 'subjects' | 'excerpt'
    >();
    expectTypeOf<keyof OwnWordsInput>().toEqualTypeOf<'pageUrl' | 'retrieved' | 'text'>();
    const keys = [
      ...Object.keys(LabelMeasureInputSchema.shape),
      ...Object.keys(ScreenItemInputSchema.shape),
      ...Object.keys(OwnWordsInputSchema.shape),
      ...Object.keys(TagOnlyInputSchema.shape),
    ];
    expect(Object.keys(OwnWordsInputSchema.shape).sort()).toEqual(['pageUrl', 'retrieved', 'text']);
    for (const key of keys) {
      expect(key).not.toMatch(PERSON_KEY);
    }
  });

  it("the strict schemas refuse a person's facts", () => {
    const measure = toLabelMeasureInput(FIXTURE_CONTEXT);
    expect(() =>
      LabelMeasureInputSchema.parse({ ...measure, sponsor: 'Fixture Person' }),
    ).toThrow();
    const screenItem = toScreenItemInput(FIXTURE_CONTEXT, 1);
    expect(() => ScreenItemInputSchema.parse({ ...screenItem, yea: 1 })).toThrow();
    const page = toOwnWordsInput(FIXTURE_CONTEXT);
    expect(() => OwnWordsInputSchema.parse({ ...page, party: 'Fixture' })).toThrow();
    const matter = toTagOnlyInput(FIXTURE_CONTEXT);
    expect(() => TagOnlyInputSchema.parse({ ...matter, sponsor: 'Fixture' })).toThrow();
  });

  it('no marker reaches a request', () => {
    const measure = toLabelMeasureInput(FIXTURE_CONTEXT);
    const screenItem = toScreenItemInput(FIXTURE_CONTEXT, 1);
    const page = toOwnWordsInput(FIXTURE_CONTEXT);
    const matter = toTagOnlyInput(FIXTURE_CONTEXT);
    for (const input of [measure, screenItem, page, matter]) {
      expect(JSON.stringify(input)).not.toContain(MARKER);
    }
    const vocabulary = {
      issues: ['defund-israel'],
      families: ['defund-israel.military-aid-israel'],
      countries: ['IL'],
    };
    const requests = [
      buildLabelARequest(measure, LABEL_RULES_V1, vocabulary, { maxTokens: 2500, cache: true }),
      buildLabelBRequest(measure, LABEL_RULES_V1, { maxTokens: 2500, cache: false }),
      buildIssueScreenRequest([screenItem], SCREEN_RULES_V1, vocabulary.issues),
      buildOwnWordsRequest(page, [{ id: 'defund-israel', name: 'Fixture issue name' }]),
      buildTagOnlyRequest(tagOnlyCustomId('f'.repeat(64)), matter, SCREEN_ISSUE_LINES).request,
    ];
    expect(requests).toHaveLength(5);
    for (const request of requests) {
      expect(JSON.stringify(toMessageParams(AI_MODEL, request))).not.toContain(MARKER);
    }
  });

  it('tag input holds title and text only', () => {
    expectTypeOf<keyof TagOnlyInput>().toEqualTypeOf<'title' | 'text'>();
    expect(Object.keys(TagOnlyInputSchema.shape).sort()).toEqual(['text', 'title']);
  });

  it('no marker reaches a tag request', () => {
    // A made-up local matter, beside the facts about its vote no tag request may carry.
    const matterRow: Readonly<Record<string, unknown>> = {
      title: 'An ordinance on fixture rental housing',
      text: 'Section 1. No rent for a fixture unit may rise by more than five percent a year.',
      vote_option: MARKER,
      voter_name: MARKER,
      party: MARKER,
      party_tallies: { fixture: MARKER },
      sponsor: MARKER,
      tally: { yes: MARKER, no: MARKER },
      member_votes: [{ name: MARKER, vote: MARKER, party: MARKER }],
    };
    const item = buildTagOnlyRequest(
      tagOnlyCustomId('a'.repeat(64)),
      toTagOnlyInput(matterRow),
      SCREEN_ISSUE_LINES,
    );
    const serialised = JSON.stringify({
      custom_id: item.customId,
      params: toMessageParams(AI_MODEL, item.request),
    });
    expect(serialised).toContain('fixture rental housing');
    expect(serialised).not.toContain(MARKER);
  });
});
