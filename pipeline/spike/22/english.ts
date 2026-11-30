// The spike's English line table: the lines of L-record-lines rendered for the owner's check, from
// this table and never from a string catalog (PIPE-spike-labels step 6; D-578).
import { RECORD_TEMPLATE_IDS } from '@citizenrun/shared/record';
import type { RecordTemplateId, RenderedLine } from '@citizenrun/shared/record';

export const ENGLISH_RECORD_LINES: Readonly<
  Record<RecordTemplateId, { readonly other: string; readonly one: string | null }>
> = {
  'record.direction_line': {
    other:
      'Voted for {{x}} of {{count}} contested measures that would {{phrase}}. ({{firstYear}} to {{lastYear}}, {{body}})',
    one: 'Voted for {{x}} of {{count}} contested measure that would {{phrase}}. ({{firstYear}} to {{lastYear}}, {{body}})',
  },
  'record.all_for': {
    other:
      'Voted for all {{count}} contested measures that would {{phrase}}. ({{firstYear}} to {{lastYear}}, {{body}})',
    one: null,
  },
  'record.all_against': {
    other:
      'Voted against all {{count}} contested measures that would {{phrase}}. ({{firstYear}} to {{lastYear}}, {{body}})',
    one: null,
  },
  'record.fast_track_note': {
    other:
      '{{count}} of these were decided on a motion to bring the measure to a vote. A yes on that motion is counted as a vote for the measure.',
    one: '1 of these was decided on a motion to bring the measure to a vote. A yes on that motion is counted as a vote for the measure.',
  },
  'record.body_line': { other: 'The {{body}} passed {{j}} of these {{count}}.', one: null },
  'record.side_line': {
    other: 'Taken together: {{k}} of {{count}} votes on the side of {{outcome}}.',
    one: 'Taken together: {{k}} of {{count}} vote on the side of {{outcome}}.',
  },
  'record.side_rule': {
    other:
      'A vote is on this side when it is for a measure that would {{effect}} or against a measure that would {{reverse}}.',
    one: null,
  },
  'record.category_for': { other: 'Votes: mostly for {{outcome}}.', one: null },
  'record.category_against': { other: 'Votes: mostly against {{outcome}}.', one: null },
  'record.too_few': { other: 'Too few counted votes for a category.', one: null },
  'record.one_or_two': {
    other: 'Counted votes: {{count}}. They are listed below.',
    one: 'Counted votes: 1. It is listed below.',
  },
  'record.listed_only': {
    other: 'No votes counted under our rules. {{count}} related votes are listed below.',
    one: 'No votes counted under our rules. 1 related vote is listed below.',
  },
  'record.absences': { other: 'Did not vote on {{count}} more.', one: null },
  'record.composition': {
    other:
      'Of the {{count}} measures counted in the {{body}} since {{sinceYear}}, {{a}} were backed by most Republicans and opposed by most Democrats, {{b}} the reverse, and {{c}} had majorities of both.',
    one: 'Of the {{count}} measure counted in the {{body}} since {{sinceYear}}, {{a}} were backed by most Republicans and opposed by most Democrats, {{b}} the reverse, and {{c}} had majorities of both.',
  },
  'record.composition_procedural': {
    other: '{{count}} measures decided only on procedural votes are listed, not counted.',
    one: '1 measure decided only on procedural votes is listed, not counted.',
  },
  'record.yes_stopped_measure': { other: 'A yes vote stopped this measure.', one: null },
  'record.procedural_vote': {
    other: 'A vote on procedure, not on the measure itself.',
    one: null,
  },
  'record.effect': { other: 'A measure that would {{phrase}}.', one: null },
  'record.sponsored': {
    other: 'Sponsored {{count}} measures that would {{phrase}}.',
    one: 'Sponsored 1 measure that would {{phrase}}.',
  },
};

/** The body names the spike's lines use; data, never a catalog string. */
export const SPIKE_BODY_NAMES: Readonly<Record<string, string>> = {
  'us-house': 'House',
  'us-senate': 'Senate',
};

const SPIKE_TEMPLATES: ReadonlySet<string> = new Set(RECORD_TEMPLATE_IDS);
const PLACEHOLDER = /\{\{([A-Za-z]+)\}\}/g;

/** The line in English: the `one` form when `count` is 1 and the line has one; a missing value throws. */
export function renderEnglish(line: RenderedLine): string {
  if (!SPIKE_TEMPLATES.has(line.template)) {
    throw new RangeError('not a spike template id');
  }
  const entry = ENGLISH_RECORD_LINES[line.template];
  const form = line.values['count'] === 1 && entry.one !== null ? entry.one : entry.other;
  return form.replace(PLACEHOLDER, (_match, name: string) => {
    const value = line.values[name];
    if (value === undefined || value === null) {
      throw new RangeError(`the line has no value for ${name}`);
    }
    return String(value);
  });
}
