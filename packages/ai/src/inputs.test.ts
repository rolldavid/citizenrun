// TEST-records-ai-inputs (INV-72): a label, screen, tag, own-words or minutes request is built only
// from a measure's or an executive document's own words, a matter's title and text, a page's own
// text, or a body's name and its minutes; no field of its inputs can hold a person's vote, party,
// tally, sponsor or name.
import { describe, expect, expectTypeOf, it } from 'vitest';
import { AI_MODEL } from './config.ts';
import {
  LabelDocumentInputSchema,
  LabelMeasureInputSchema,
  ScreenItemInputSchema,
  buildIssueScreenRequest,
  buildLabelARequest,
  buildLabelBRequest,
  toLabelDocumentInput,
  toLabelMeasureInput,
  toScreenItemInput,
} from './labels.ts';
import type { LabelDocumentInput, LabelMeasureInput, ScreenItemInput } from './labels.ts';
import { toMessageParams } from './messages.ts';
import {
  MinutesInputSchema,
  buildMinutesRequest,
  minutesCustomId,
  toMinutesInput,
} from './minutes.ts';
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

  it('no marker reaches either minutes request', () => {
    // The minutes input is the body's name, the meeting date and the text: no roster, no party,
    // no earlier vote (R3). Matching a printed name to a person is code.
    expect(Object.keys(MinutesInputSchema.shape).sort()).toEqual([
      'bodyName',
      'meetingDate',
      'text',
    ]);
    const minutesRow: Readonly<Record<string, unknown>> = {
      ...FIXTURE_CONTEXT,
      bodyName: 'Fixture Town Board',
      meetingDate: '2026-10-06',
      text: 'Motion to approve the fixture budget. Ayes: Fixture Member 1, Fixture Member 2.',
      roster: [{ name: MARKER, party: MARKER }],
      earlier_votes: [{ vote: MARKER }],
    };
    for (const pass of ['A', 'B'] as const) {
      const item = buildMinutesRequest(
        minutesCustomId('b'.repeat(64), pass),
        toMinutesInput(minutesRow),
        { attempt: 1 },
      );
      const serialised = JSON.stringify({
        custom_id: item.customId,
        params: toMessageParams(AI_MODEL, item.request),
      });
      expect(serialised).toContain('Fixture Town Board');
      expect(serialised).not.toContain(MARKER);
    }
  });

  it("the document input holds an order's own words only", () => {
    expectTypeOf<keyof LabelDocumentInput>().toEqualTypeOf<
      'kind' | 'identifier' | 'date' | 'basis' | 'title' | 'text'
    >();
    const keys = Object.keys(LabelDocumentInputSchema.shape);
    expect(keys.sort()).toEqual(['basis', 'date', 'identifier', 'kind', 'text', 'title']);
    for (const key of keys) {
      expect(key).not.toMatch(PERSON_KEY);
      expect(key).not.toMatch(/office|holder|signer|scope|key/i);
    }
  });

  it("no marker of an order's metadata reaches a document request", () => {
    // A made-up executive order row, beside the facts about its signer no request may carry.
    const orderRow: Readonly<Record<string, unknown>> = {
      kind: 'executive_order',
      identifier: 'E.O. 14999',
      date: '2026-01-02',
      basis: 'text',
      title: 'Strengthening Fixture Oversight',
      text: 'Sec. 2. The Attorney General shall establish a fixture review board.',
      key: MARKER,
      office_key: MARKER,
      person_key: MARKER,
      holder_basis: MARKER,
      holder_conflict: MARKER,
      signer: MARKER,
      party: MARKER,
      sponsor: MARKER,
      tally: { yea: MARKER },
      member_votes: [{ name: MARKER, vote: MARKER, party: MARKER }],
      action_text: MARKER,
      source_url: MARKER,
    };
    const order = toLabelDocumentInput(orderRow);
    expect(JSON.stringify(order)).not.toContain(MARKER);
    expect(() => LabelDocumentInputSchema.parse({ ...order, person_key: 'x' })).toThrow();
    expect(() => LabelDocumentInputSchema.parse({ ...order, office_key: 'x' })).toThrow();
    const vocabulary = {
      issues: ['policing-justice'],
      families: ['policing-justice.police-oversight'],
      countries: [],
    };
    for (const request of [
      buildLabelARequest(order, LABEL_RULES_V1, vocabulary, { maxTokens: 2500, cache: true }),
      buildLabelBRequest(order, LABEL_RULES_V1, { maxTokens: 2500, cache: false }),
    ]) {
      const serialised = JSON.stringify(toMessageParams(AI_MODEL, request));
      expect(serialised).toContain('fixture review board');
      expect(serialised).not.toContain(MARKER);
    }
  });
});
