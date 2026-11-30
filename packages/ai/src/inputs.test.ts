// TEST-records-ai-inputs (INV-72): a label or screen request is built only from a measure's own
// words; no field of its inputs can hold a person's vote, party, tally or sponsor.
import { describe, expect, it } from 'vitest';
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
import { toMessageParams } from './messages.ts';
import { LABEL_RULES_V1 } from './prompts/label-v1.ts';
import { SCREEN_RULES_V1 } from './prompts/screen-v1.ts';

const MARKER = 'MARKER-7f3a';
const PERSON_KEY = /vote|party|tally|sponsor|member|yea|nay|person/i;

/** A made-up measure row holding the six fields and the facts no request may carry. */
const FIXTURE_MEASURE: Readonly<Record<string, unknown>> = {
  body: 'us-house',
  identifier: 'H.R. 1834',
  title: 'Fixture Aid Act',
  versionCode: 'ih',
  basis: 'whole',
  text: 'SEC. 1. No funds may be used for fixture assistance.',
  subjects: ['Fixture subject'],
  excerpt: 'SEC. 1. No funds may be used.',
  sponsor: MARKER,
  cosponsors: [MARKER],
  yea: MARKER,
  nay: MARKER,
  party_tallies: { fixture: MARKER },
  member_votes: [{ name: MARKER, vote: MARKER }],
};

describe('label inputs', () => {
  it('a label input has only the six fields', () => {
    expect(Object.keys(LabelMeasureInputSchema.shape).sort()).toEqual(
      ['basis', 'body', 'identifier', 'text', 'title', 'versionCode'].sort(),
    );
    expect(Object.keys(ScreenItemInputSchema.shape).sort()).toEqual(
      ['body', 'excerpt', 'identifier', 'n', 'subjects', 'title'].sort(),
    );
    for (const key of [
      ...Object.keys(LabelMeasureInputSchema.shape),
      ...Object.keys(ScreenItemInputSchema.shape),
    ]) {
      expect(key).not.toMatch(PERSON_KEY);
    }
  });

  it("the strict schemas refuse a person's facts", () => {
    const measure = toLabelMeasureInput(FIXTURE_MEASURE);
    expect(() =>
      LabelMeasureInputSchema.parse({ ...measure, sponsor: 'Fixture Person' }),
    ).toThrow();
    const screenItem = toScreenItemInput(FIXTURE_MEASURE, 1);
    expect(() => ScreenItemInputSchema.parse({ ...screenItem, yea: 1 })).toThrow();
  });

  it('no marker reaches a request', () => {
    const measure = toLabelMeasureInput(FIXTURE_MEASURE);
    const screenItem = toScreenItemInput(FIXTURE_MEASURE, 1);
    expect(JSON.stringify(measure)).not.toContain(MARKER);
    expect(JSON.stringify(screenItem)).not.toContain(MARKER);
    const vocabulary = {
      issues: ['defund-israel'],
      families: ['defund-israel.military-aid-israel'],
      countries: ['IL'],
    };
    const requests = [
      buildLabelARequest(measure, LABEL_RULES_V1, vocabulary, { maxTokens: 2500, cache: true }),
      buildLabelBRequest(measure, LABEL_RULES_V1, { maxTokens: 2500, cache: false }),
      buildIssueScreenRequest([screenItem], SCREEN_RULES_V1, vocabulary.issues),
    ];
    for (const request of requests) {
      expect(JSON.stringify(toMessageParams(AI_MODEL, request))).not.toContain(MARKER);
    }
  });
});
