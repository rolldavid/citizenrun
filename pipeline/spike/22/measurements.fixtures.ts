// Test fixtures of the spike's report: made-up versions, findings files and plans. Nothing here is
// a real measure's label or a real person.
import type { LabelFindingsFile } from '../../records/label-collect.ts';
import type { StoredLabel } from '../../records/label-collect.ts';
import type { SpikePlan, VersionRow } from './resolver.ts';

export const FIXTURE_NOW = new Date('2026-11-30T12:00:00.000Z');

export function sha(n: number, letter = 'a'): string {
  // The number leads, so the first 40 characters (a custom id's) differ too.
  return `${letter}${String(n).padStart(6, '0')}${'0'.repeat(57)}`;
}

export function fixtureVersion(n: number, overrides: Partial<VersionRow> = {}): VersionRow {
  const group = overrides.group ?? 'congress';
  const measureKey =
    group === 'congress'
      ? `congress:119:hr:${String(9000 + n)}`
      : `openstates:ocd-bill/00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  return {
    version_key: `${measureKey}@${group === 'congress' ? 'eh' : 'title'}`,
    measure_key: measureKey,
    group,
    body: group === 'congress' ? 'us-house' : 'wa-house',
    identifier: group === 'congress' ? `H.R. ${String(9000 + n)}` : `HB ${String(n)}`,
    title: `Fixture measure ${String(n)}`,
    version_code: group === 'congress' ? 'eh' : 'title',
    text_url: 'https://www.govinfo.gov/bulkdata/BILLS/119/1/hr/BILLS-119hr9000eh.xml',
    basis: 'whole',
    code_mixed: false,
    parts: [{ text_sha256: sha(n), heading: null, quote_source: 'text', chars: 1000 }],
    last_vote_on: '2026-01-08',
    subjects: [],
    keyword_issues: group === 'washington' ? [] : null,
    ...overrides,
  };
}

export function fixturePlan(overrides: Partial<SpikePlan> = {}): SpikePlan {
  return {
    run_id: 'zz-fixture-run',
    created_at: FIXTURE_NOW.toISOString(),
    seed: 20261115,
    measures_sha256: 'f'.repeat(64),
    dump_month: '2026-11',
    halves: { one: [], two: [] },
    status: 'selected',
    screen_submitted_at: null,
    half_one_submitted_at: null,
    half_two_submitted_at: null,
    counts_made_at: null,
    ...overrides,
  };
}

type Usage = Partial<LabelFindingsFile['usage']>;

export function findings(
  pass: 'LA' | 'LB' | 'S',
  textSha256: string,
  overrides: Partial<Omit<LabelFindingsFile, 'usage'>> & { usage?: Usage } = {},
): LabelFindingsFile {
  const { usage, ...rest } = overrides;
  return {
    text_sha256: textSha256,
    pass,
    version_key: null,
    body: 'us-house',
    basis: pass === 'S' ? null : 'whole',
    batch_id: 'msgbatch_fake_1',
    custom_id: `L${textSha256.slice(0, 40)}${pass === 'LB' ? 'B' : 'A'}`,
    model: 'claude-haiku-5-5',
    prompt_version: 'label-v1',
    rubric_versions: {},
    status: 'ok',
    attempt: 1,
    collected_at: FIXTURE_NOW.toISOString(),
    labels: [],
    unrelated: pass === 'LA' ? { value: false, quote: null } : null,
    binding: pass === 'LA' ? true : null,
    lines: [],
    items: [],
    dropped: {},
    usage: {
      input_tokens: 1000,
      output_tokens: 100,
      cache_read_tokens: 0,
      cache_write_tokens: 0,
      ...usage,
    },
    ...rest,
  };
}

/** Pass A with one directed label of `family`, and pass B agreeing (or not). */
export function agreeingPair(
  textSha256: string,
  family: string,
  yesMeans: 'advances' | 'reverses',
  agree = true,
): { la: LabelFindingsFile; lb: LabelFindingsFile } {
  const issue = family.slice(0, family.indexOf('.'));
  const quote = 'Fixture quote that grounds in the text.';
  return {
    la: findings('LA', textSha256, {
      labels: [{ issue, family, country: null, yes_means: yesMeans, quote, method: 'two_pass' }],
    }),
    lb: findings('LB', textSha256, {
      lines: [
        {
          issue,
          family,
          country: null,
          direction: agree ? yesMeans : yesMeans === 'advances' ? 'reverses' : 'advances',
          clean: 'clean',
          quote,
        },
      ],
    }),
  };
}

export function storedLabel(family: string, overrides: Partial<StoredLabel> = {}): StoredLabel {
  return {
    issue: family.slice(0, family.indexOf('.')),
    family,
    country: null,
    quote: 'Fixture quote.',
    yesMeans: 'advances',
    method: 'two_pass',
    status: 'tagged',
    labelReason: null,
    mixed: false,
    ...overrides,
  };
}
