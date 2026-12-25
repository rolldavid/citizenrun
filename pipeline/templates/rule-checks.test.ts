import { gzipSync } from 'node:zlib';
import { bucketKeys } from '../lib/bucket.ts';
import { MS_2027_CALENDAR } from '../lib/fetch/ms-calendar.ts';
import { textSha256 } from '../crawlers/text-store.ts';
import type { BElection, BFilingTrack, FieldMetaRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { ZZ_ELECTIONS } from '../__fixtures__/s05/zz-elections.ts';
import { runStage } from '../lib/runner.ts';
import type { RunContext, StageModule } from '../lib/runner.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import type { FakeAnswer } from './__fixtures__/zz-fake-fetcher.ts';
import { fakeFetcher, fixtureContext } from './__fixtures__/zz-fake-fetcher.ts';
import { templateChecksKey } from './checked.ts';
import type { ExtendedCheck } from './rule-extension.ts';
import { groundCited } from './ground.ts';
import type { GroundItem } from './ground.ts';
import {
  electionCheck,
  previousRules,
  preserveRuleChecks,
  readRuleChecks,
  RULE_CHECKS_FILE,
  ruleReceipts,
  trackCheck,
} from './rule-checks.ts';

const now = new Date('2026-12-20T10:00:00.000Z');
const source = 'https://example.test/zz/code';
const sentence = 'The filing fee is $10.50 for a regular election.';
const original = '2026-10-01T00:00:00.000Z';
const citation = 'ZZ Fixture Code 24';
const p: FieldMetaRow = {
  source_url: source,
  quote: sentence,
  rule_citation: citation,
  confidence: 'medium',
  checked_at: original,
};
const template: GroundItem = {
  path: 'fixture',
  node: { source_url: source, citation, quote: sentence },
};
const row = (val: FieldMetaRow = p): BElection => {
  const election = ZZ_ELECTIONS[0];
  if (!election) throw Error('No election');
  return { ...election, field_meta: { election_date: val } };
};
const track: BFilingTrack = {
  source_key: 'zz-track',
  election_key: 'zz-election',
  track: 'nonpartisan',
  basis: 'computed',
  opens_on: null,
  closes_on: '2027-01-12',
  closes_time: null,
  petition_due: null,
  petition_opens: null,
  fee_cents: 1050,
  signatures: null,
  where_to_file: null,
  source_url: source,
  rule_citation: 'ZZ Fixture Code 10',
  confidence: 'medium',
  checked_at: original,
  quote: 'A candidate files on the third Tuesday before the election.',
  field_meta: { fee_cents: p },
};

async function table(
  ctx: RunContext,
  id: StageModule['id'],
  name: string,
  rows: ReadonlyArray<Record<string, unknown>>,
  state = 'ZZ',
) {
  const module: StageModule = {
    id,
    milestone: 2,
    states: () => Promise.resolve([state]),
    blockingChecks: [],
    async run(_ctx, _state, opts) {
      const file = await opts.out.writeRows(name, rows);
      return { files: [file], checks: [], datasets: {} };
    },
  };
  const result = await runStage(module, ctx, [state], { dryRun: false });
  expect(result.exitCode).toBe(0);
}

async function setup(body: string | null = sentence) {
  const bucket = createMemoryBucket();
  const fetcher = fakeFetcher(
    bucket,
    body === null ? {} : { [source]: { body, contentType: 'text/plain' } },
  );
  const ctx = fixtureContext({ bucket, fetcher, now });
  await table(ctx, 's04-expand', 'elections', [row(), row()]);
  await table(ctx, 's05-deadlines', 'filing_tracks', [track]);
  const items = await previousRules(ctx, 'ZZ', [template]);
  return { ctx, fetcher, items };
}

describe('rechecking exact calendar citations', () => {
  it('checks a page once and applies only the verified quote to all its uses', async () => {
    const { ctx, fetcher, items } = await setup();
    expect(items).toHaveLength(2);
    const marks = await groundCited(ctx, [template, ...items], {
      state: 'ZZ',
      previous: null,
      rulePaths: new Set(items.map((t) => t.path)),
    });
    expect(fetcher.requests).toHaveLength(1);
    expect(marks.fixture?.grounded).toBe(true);
    const receipts = ruleReceipts('ZZ', items, marks, now);
    expect(receipts.find((r) => r.reason === 'grounded')).toMatchObject({
      elections: 2,
      tracks: 0,
      fields: 1,
      checked_at: now.toISOString(),
    });
    expect(receipts.find((r) => r.reason === 'not_found')).toMatchObject({
      elections: 0,
      tracks: 1,
      fields: 0,
      checked_at: null,
    });
    expect(JSON.stringify(receipts)).not.toContain(sentence);
    await table(ctx, 's03-templates', RULE_CHECKS_FILE, receipts);
    const checks = await readRuleChecks(ctx, 'ZZ');
    expect(checks.size).toBe(1);
    expect(electionCheck('ZZ', row(), checks)).toEqual(
      row({ ...p, checked_at: now.toISOString() }),
    );
    expect(electionCheck('YY', row(), checks)).toEqual(row());
    expect(trackCheck('ZZ', track, checks)).toEqual({
      ...track,
      field_meta: { fee_cents: { ...p, checked_at: now.toISOString() } },
    });
    expect(trackCheck('ZZ', { ...track, basis: 'scraped' }, checks).field_meta).toEqual(
      track.field_meta,
    );
    for (const diff of [
      { rule_citation: 'Another law' },
      { quote: sentence + ' Changed.' },
      { source_url: source + '/other' },
      { checked_at: '2026-12-21T12:00:00.000Z' },
      { second_source_url: 'https://another.test' },
    ]) {
      const unchanged = row({ ...p, ...diff });
      expect(electionCheck('ZZ', unchanged, checks)).toBe(unchanged);
    }
  });
  it('never refreshes the field proof from a fresh closing date', async () => {
    const { ctx, items } = await setup(track.quote);
    const marks = await groundCited(ctx, items, {
      state: 'ZZ',
      previous: null,
      rulePaths: new Set(items.map((t) => t.path)),
    });
    await table(ctx, 's03-templates', RULE_CHECKS_FILE, ruleReceipts('ZZ', items, marks, now));
    const checks = await readRuleChecks(ctx, 'ZZ');
    expect(trackCheck('ZZ', track, checks)).toEqual({ ...track, checked_at: now.toISOString() });
    expect(electionCheck('ZZ', row(), checks)).toEqual(row());
  });
  it('excludes off-host, past editions, low confidence, derived and partial citations', async () => {
    const { ctx } = await setup();
    const invalid = [
      { source_url: 'https://somewhere.test/zz/code' },
      { source_url: 'https://example.test/law/2024/zz' },
      { source_url: 'https://example.test/archive/zz' },
      { source_url: 'https://other@example.test/zz' },
      { source_url: 'http://example.test/zz' },
      { confidence: 'low' },
      { quote: 'Five days.' },
      { derived: { rule: 'result_cycle' } },
      { conflict: [] },
      { quote: null },
      { rule_citation: 'a (deadline). b (signatures)' },
    ];
    await table(
      ctx,
      's04-expand',
      'elections',
      invalid.map((diff) => ({ field_meta: { election_date: { ...p, ...diff } } })),
    );
    await table(ctx, 's05-deadlines', 'filing_tracks', [{ ...track, basis: 'scraped' }]);
    expect(await previousRules(ctx, 'ZZ', [template])).toEqual([]);
  });
  it.each([
    null,
    'The filing fee is $1050 for a regular election.',
    'The filing fee is $10.51 for a regular election.',
  ])('keeps the original check when a page fails or its amount changed', async (body) => {
    const { ctx, items } = await setup(body);
    const marks = await groundCited(ctx, items, {
      state: 'ZZ',
      previous: null,
      rulePaths: new Set(items.map((t) => t.path)),
    });
    expect(ruleReceipts('ZZ', items, marks, now).every((r) => r.checked_at === null)).toBe(true);
  });
  it('rejects duplicate, wrong-state, future and carried timestamps', async () => {
    const { ctx, items } = await setup();
    expect((await readRuleChecks(ctx, 'ZZ')).size).toBe(0);
    const marks = await groundCited(ctx, items, {
      state: 'ZZ',
      previous: null,
      rulePaths: new Set(items.map((t) => t.path)),
    });
    const receipt = ruleReceipts('ZZ', items, marks, now).find((r) => r.reason === 'grounded');
    if (!receipt) throw Error('No checked date');
    for (const rows of [
      [receipt, receipt],
      [{ ...receipt, state: 'YY' }],
      [{ ...receipt, checked_at: '2026-12-21T12:00:00.000Z' }],
      [{ ...receipt, reason: 'carried' }],
    ]) {
      await table(ctx, 's03-templates', RULE_CHECKS_FILE, rows);
      expect((await readRuleChecks(ctx, 'ZZ')).size).toBe(0);
    }
  });
});

it('dates an exact Senate PDF check only when in the template group and shows the reviewed link on each replay', async () => {
  const html = 'https://www.nysenate.gov/legislation/laws/ELN/8-100';
  const url = 'https://legislation.nysenate.gov/pdf/laws/ELN8-100/';
  const bucket = createMemoryBucket();
  const fetcher = fakeFetcher(bucket, { [url]: { contentType: 'text/plain', body: sentence } });
  const ctx = fixtureContext({ bucket, fetcher, now });
  const old = { ...p, source_url: html, confidence: 'high' as const };
  const input = row(old);
  await table(ctx, 's04-expand', 'elections', [input], 'NY');
  expect(await previousRules(ctx, 'NY', [template])).toEqual([]);
  const templates = [{ ...template, node: { ...template.node, source_url: url } }];
  const probes = await previousRules(ctx, 'NY', templates);
  expect(probes.map((t) => t.node.source_url)).toEqual([url]);
  const marks = await groundCited(ctx, probes, {
    state: 'NY',
    previous: null,
    rulePaths: new Set(probes.map((t) => t.path)),
  });
  const receipts = ruleReceipts('NY', probes, marks, now);
  await table(ctx, 's03-templates', RULE_CHECKS_FILE, receipts, 'NY');
  const checks = await readRuleChecks(ctx, 'NY');
  const revised = electionCheck('NY', input, checks);
  expect(revised.field_meta.election_date).toMatchObject({
    source_url: url,
    checked_at: now.toISOString(),
    confidence: 'medium',
  });
  for (const other of [
    html + '?year=2021',
    html + '/history',
    html.replace('8-100', '8-101'),
    html.replace('/ELN/', '/TWN/'),
  ]) {
    const different = row({ ...old, source_url: other });
    expect(electionCheck('NY', different, checks)).toBe(different);
  }
  expect(electionCheck('NJ', input, checks)).toBe(input);
  await table(ctx, 's04-expand', 'elections', [revised], 'NY');
  expect(await previousRules(ctx, 'NY', templates)).toEqual(probes);
});

it('accepts only the reviewed Pennsylvania Election Code and still requires exact text', async () => {
  const code = 'https://www.legis.state.pa.us/WU01/LI/LI/US/HTM/1937/0/0320..HTM';
  const bucket = createMemoryBucket();
  const fetcher = fakeFetcher(bucket, { [code]: { body: sentence, contentType: 'text/plain' } });
  const ctx = fixtureContext({ bucket, fetcher, now });
  const pages = [{ ...template, node: { ...template.node, source_url: code } }];
  const rejected = [
    code.replace('0320', '0321'),
    code.replace('1937', '2022'),
    code.replace('US/HTM', 'US/PDF'),
    code.replace('/WU01/', '/archive/WU01/'),
    code + '?version=original',
    code + '#section',
    code.replace('https:', 'http:'),
  ];
  const records = [code, ...rejected].map((url) => row({ ...p, source_url: url }));
  records.push(row({ ...p, source_url: code, quote: sentence.replace('10.50', '1050') }));
  for (const state of ['ZZ', 'PA']) {
    await table(ctx, 's04-expand', 'elections', records, state);
    await table(ctx, 's05-deadlines', 'filing_tracks', [], state);
  }
  expect(await previousRules(ctx, 'ZZ', pages)).toEqual([]);
  expect(await previousRules(ctx, 'PA', [template])).toEqual([]);
  const probes = await previousRules(ctx, 'PA', pages);
  expect(probes.map((probe) => probe.node.source_url)).toEqual([code, code]);
  const marks = await groundCited(ctx, probes, {
    state: 'PA',
    previous: null,
    rulePaths: new Set(probes.map((probe) => probe.path)),
  });
  expect(fetcher.requests.map((request) => request.url)).toEqual([code]);
  expect(
    ruleReceipts('PA', probes, marks, now)
      .map((r) => r.reason)
      .sort(),
  ).toEqual(['grounded', 'not_found']);
});

describe('Illinois statute continuation lines', () => {
  const url = 'https://ilga.gov/Documents/legislation/ilcs/documents/001000050K7-12.htm';
  const page =
    '<table width="500"><tr><td>A candidate files</td></tr>' +
    '<tr><td><table width="100%" border="0" cellspacing="0" cellpadding="0"><tr>' +
    '<td width="1"><code><font size="2" face="Courier New">&nbsp;&nbsp;</font></code></td>' +
    '<td><div align="justify"><code><font size="2" face="Courier New">on day 134.</font></code></div></td>' +
    '</tr></table></td></tr></table>';
  async function verify(sourceUrl: string, body: string) {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, { [sourceUrl]: { body, contentType: 'text/html' } });
    const ctx = fixtureContext({ bucket, fetcher, now });
    const item = {
      path: 'law',
      node: { source_url: sourceUrl, quote: 'A candidate files on day 134.', citation: 'fixture' },
    };
    const marks = await groundCited(ctx, [item], {
      state: 'IL',
      previous: null,
      rulePaths: new Set(['law']),
    });
    return marks['law']?.grounded;
  }
  it('removes only the printed indent without loosening the exact quote comparison', async () => {
    expect(await verify(url, page)).toBe(true);
    expect(await verify(url, page.replace('134', '135'))).toBe(false);
    expect(await verify(url, page.replace('day 134', 'day | 134'))).toBe(false);
    expect(await verify(url, page.replace('&nbsp;', 'unless'))).toBe(false);
    expect(await verify(url, page.replace('width="1"', 'width="10"'))).toBe(false);
    expect(await verify(url, page.replace('width="500"', 'width="600"'))).toBe(false);
    expect(await verify(url.replace('ilga.gov', 'example.test'), page)).toBe(false);
  });
});

describe('temporary calendar source outages', () => {
  const recent = new Date(now.getTime() + 3_600_000);
  async function verified() {
    const { ctx, items } = await setup();
    const marks = await groundCited(ctx, items, {
      state: 'ZZ',
      previous: null,
      rulePaths: new Set(items.map((i) => i.path)),
    });
    await table(ctx, 's03-templates', RULE_CHECKS_FILE, ruleReceipts('ZZ', items, marks, now));
    const checks = await readRuleChecks(ctx, 'ZZ');
    await table(ctx, 's04-expand', 'elections', [electionCheck('ZZ', row(), checks)]);
    await table(ctx, 's05-deadlines', 'filing_tracks', [trackCheck('ZZ', track, checks)]);
    return ctx.bucket;
  }

  async function replay(
    bucket: RunContext['bucket'],
    answer?: FakeAnswer,
    when = recent,
    pageChanged = false,
  ) {
    const fetcher = fakeFetcher(bucket, answer ? { [source]: answer } : {});
    const ctx = fixtureContext({ bucket, fetcher, now: when });
    const probes = await previousRules(ctx, 'ZZ', [template]);
    const outages = new Set<string>();
    const marks = await groundCited(ctx, probes, {
      state: 'ZZ',
      previous: null,
      rulePaths: new Set(probes.map((i) => i.path)),
      outages,
    });
    const receipts = await preserveRuleChecks(
      ctx,
      'ZZ',
      probes,
      ruleReceipts('ZZ', probes, marks, ctx.now),
      outages,
      pageChanged
        ? {
            schema_version: 1,
            state: 'ZZ',
            written_at: when.toISOString(),
            pages: { [source]: { checked_at: when.toISOString(), unchanged: false } },
            nodes: {},
          }
        : null,
    );
    await table(ctx, 's03-templates', RULE_CHECKS_FILE, receipts);
    return { checks: await readRuleChecks(ctx, 'ZZ'), receipts };
  }

  it('retains only the proofs actually used on identical results, through repeated outages', async () => {
    const bucket = await verified();
    for (const answer of [
      undefined,
      { kind: 'error', status: 503, reason: 'http_status' },
    ] as const) {
      const { checks, receipts } = await replay(bucket, answer);
      const receipt = receipts.find((r) => r.reason === 'carried');
      expect(receipt?.checked_at).toBe(now.toISOString());
      expect(receipt?.carried_uses).toHaveLength(2);
      expect(JSON.stringify(receipt)).not.toContain('zz-track');
      expect(trackCheck('ZZ', track, checks).field_meta.fee_cents?.checked_at).toBe(
        now.toISOString(),
      );
      expect(electionCheck('ZZ', row(), checks).field_meta.election_date?.checked_at).toBe(
        now.toISOString(),
      );
      for (const change of [
        { fee_cents: 1051 },
        { source_key: 'zz-other' },
        { election_key: 'zz-other' },
        { closes_on: '2027-01-13' },
      ]) {
        const other = { ...track, ...change };
        expect(trackCheck('ZZ', other, checks)).toEqual(other);
      }
      for (const change of [
        { source_url: source + '-new' },
        { quote: sentence + '.' },
        { rule_citation: 'ZZ Fixture Code 25' },
      ]) {
        const other = row({ ...p, ...change });
        expect(electionCheck('ZZ', other, checks)).toEqual(other);
      }
      const changed = { ...row(), election_date: '2027-06-01' };
      expect(electionCheck('ZZ', changed, checks)).toEqual(changed);
    }
    const expired = await replay(bucket, undefined, new Date(now.getTime() + 86_400_001));
    expect(expired.checks.size).toBe(0);
  });

  it('never promotes a successful citation that the prior calendar did not use', async () => {
    const bucket = await verified();
    const ctx = fixtureContext({ bucket, fetcher: fakeFetcher(bucket, {}), now });
    await table(ctx, 's04-expand', 'elections', [row()]);
    await table(ctx, 's05-deadlines', 'filing_tracks', [track]);
    expect((await replay(bucket)).checks.size).toBe(0);
  });

  it('honors a newer change event and does not revive the match on a second outage', async () => {
    const bucket = await verified();
    expect((await replay(bucket, undefined, recent, true)).checks.size).toBe(0);
    expect((await replay(bucket)).checks.size).toBe(0);
  });

  it('withholds a past match when its saved text has been corrupted', async () => {
    const bucket = await verified();
    const key = bucketKeys.textCache(textSha256(sentence));
    await bucket.putBytes(key, gzipSync('No longer the same law.'), 'application/gzip');
    expect((await replay(bucket)).checks.size).toBe(0);
  });

  it.each([
    { kind: 'disallowed', reason: 'blocked_host' },
    { kind: 'challenge', status: 503 },
    { kind: 'error', reason: 'http_status', status: 429 },
    { kind: 'error', reason: 'http_status', status: 404 },
    { kind: 'error', reason: 'http_status', status: 403 },
    { kind: 'error', reason: 'redirect_refused', status: 302 },
    { contentType: 'text/plain', body: 'The filing fee is $10.51 for a regular election.' },
    { contentType: 'application/octet-stream', body: sentence },
  ] satisfies FakeAnswer[])(
    'does not recover a denied, changed or unreadable law %#',
    async (answer) => {
      const bucket = await verified();
      expect((await replay(bucket, answer)).checks.size).toBe(0);
      expect((await replay(bucket)).checks.size).toBe(0);
    },
  );
});

describe('check a longer citation emitted after the document read', () => {
  const full = sentence + ' Except when the local election office is closed.';
  const evidence = { ...p, quote: full };
  const election = row(evidence);
  const amount = { ...track, field_meta: { fee_cents: evidence } };
  const eligible = { elections: [election, election], tracks: [amount] };
  async function prepare() {
    const { ctx, fetcher, items } = await setup(full);
    const marks = await groundCited(ctx, items, {
      state: 'ZZ',
      previous: null,
      rulePaths: new Set(items.map((r) => r.path)),
    });
    const previous = ruleReceipts('ZZ', items, marks, now);
    await table(ctx, 's03-templates', RULE_CHECKS_FILE, previous);
    return { ctx, fetcher, previous };
  }
  it('checks a longer exact passage once, records both IDs and keeps the original time', async () => {
    const { ctx, fetcher, previous } = await prepare();
    const receipts: ExtendedCheck[] = [];
    const checked = await readRuleChecks(
      { ...ctx, now: new Date('2026-12-20T11:00:00.000Z') },
      'ZZ',
      { ...eligible, receipts },
    );
    const expected = { ...evidence, checked_at: now.toISOString() };
    expect(receipts).toHaveLength(1);
    expect(receipts[0]).toMatchObject({
      state: 'ZZ',
      checked_at: now.toISOString(),
      prior_id: previous.find((r) => r.reason === 'grounded')?.id,
      text_sha256: textSha256(full),
    });
    expect(receipts[0]?.id).not.toBe(receipts[0]?.prior_id);
    expect(JSON.stringify(receipts)).not.toContain(source);
    expect(electionCheck('ZZ', election, checked)).toEqual(row(expected));
    expect(trackCheck('ZZ', amount, checked)).toEqual({
      ...amount,
      field_meta: { fee_cents: expected },
    });
    expect(fetcher.requests).toHaveLength(1);
  });
  it('does not extend a denial, changed page or unavailable document', async () => {
    const { ctx, previous } = await prepare();
    const receipts: ExtendedCheck[] = [];
    const good = await readRuleChecks(ctx, 'ZZ', { ...eligible, receipts });
    const extended = receipts[0];
    if (!extended) throw Error('missing fixture proof');
    expect(good.size).toBe(2);
    const denied = {
      ...previous[0],
      id: extended.id,
      checked_at: null,
      text_sha256: null,
      reason: 'not_found',
    };
    await table(ctx, 's03-templates', RULE_CHECKS_FILE, [...previous, denied]);
    expect((await readRuleChecks(ctx, 'ZZ', { ...eligible, receipts: [] })).size).toBe(1);
    await table(ctx, 's03-templates', RULE_CHECKS_FILE, previous);
    await ctx.bucket.putBytes(
      templateChecksKey('ZZ'),
      new TextEncoder().encode(
        JSON.stringify({
          schema_version: 1,
          state: 'ZZ',
          written_at: now.toISOString(),
          pages: { [source]: { checked_at: now.toISOString(), unchanged: false } },
          nodes: {},
        }),
      ),
      'application/json',
    );
    expect((await readRuleChecks(ctx, 'ZZ', { ...eligible, receipts: [] })).size).toBe(1);
  });
  it.each(['digest', 'gzip', 'clock', 'carried', 'future'])(
    'cannot use %s as an extension',
    async (mode) => {
      const { ctx, previous } = await prepare();
      const key = bucketKeys.textCache(textSha256(full));
      if (mode === 'digest')
        await ctx.bucket.putBytes(key, gzipSync(full + ' Other words.'), 'application/gzip');
      if (mode === 'gzip')
        await ctx.bucket.putBytes(key, new Uint8Array([1, 2]), 'application/gzip');
      if (mode === 'carried')
        await table(
          ctx,
          's03-templates',
          RULE_CHECKS_FILE,
          previous.map((r) => ({ ...r, reason: 'carried', carried_uses: [r.id] })),
        );
      const at =
        mode === 'clock'
          ? '2026-12-24T11:00:00.000Z'
          : mode === 'future'
            ? '2026-12-20T09:59:00.000Z'
            : now;
      const receipts: ExtendedCheck[] = [];
      const checked = await readRuleChecks({ ...ctx, now: new Date(at) }, 'ZZ', {
        ...eligible,
        receipts,
      });
      expect(receipts).toEqual([]);
      expect(electionCheck('ZZ', election, checked)).toBe(election);
    },
  );
  it('requires identical provision, publisher and punctuation, and an eligible computed field', async () => {
    const { ctx } = await prepare();
    const elections = [
      { rule_citation: 'Other law' },
      { source_url: source + '/else' },
      { quote: full.replace('closed.', 'closed!') },
      { quote: full.replace('10.50', '1050') },
      { confidence: 'low' as const },
      { second_source_url: 'https://example.test/other' },
    ].map((v) => row({ ...evidence, ...v }));
    const receipts: ExtendedCheck[] = [];
    await readRuleChecks(ctx, 'ZZ', {
      elections,
      tracks: [{ ...amount, basis: 'scraped' }],
      receipts,
    });
    expect(receipts).toEqual([]);
  });
});

it('checks only the reviewed December 2026 Mississippi calendar during its 2027 cycle', async () => {
  const url = MS_2027_CALENDAR;
  const bucket = createMemoryBucket();
  const fetcher = fakeFetcher(bucket, {});
  const ctx = fixtureContext({ bucket, fetcher, now: new Date('2027-01-01T12:00:00Z') });
  const pages = [{ ...template, node: { ...template.node, source_url: url } }];
  const records = [
    url,
    url + '?v=1',
    url.replace('12.9', '12.8'),
    url.replace('2027', '2026'),
    url.replace('www.', ''),
  ].map((source_url) => row({ ...p, source_url }));
  for (const state of ['ZZ', 'MS']) {
    await table(ctx, 's04-expand', 'elections', records, state);
    await table(ctx, 's05-deadlines', 'filing_tracks', [], state);
  }
  expect(await previousRules(ctx, 'ZZ', pages)).toEqual([]);
  expect(await previousRules(ctx, 'MS', [template])).toEqual([]);
  expect((await previousRules(ctx, 'MS', pages)).map((q) => q.node.source_url)).toEqual([url]);
  expect(
    await previousRules({ ...ctx, now: new Date('2028-01-01T12:00:00Z') }, 'MS', pages),
  ).toEqual([]);
});

it('keeps prior-year Florida Statutes current in the new year while still rejecting past-year guides and older editions', async () => {
  const flCourtStatute = 'https://www.flsenate.gov/Laws/Statutes/2026/105.031';
  const flMuniStatute = 'https://www.flsenate.gov/Laws/Statutes/2026/99.012';
  const flOldStatute = 'https://www.flsenate.gov/Laws/Statutes/2025/105.031';
  const flCalendar2026 = 'https://files.floridados.gov/media/711204/2026-calendar-20260713.pdf';
  const alCalendar2026 =
    'https://www.sos.alabama.gov/sites/default/files/election-2026/AdminCalendar%20-2026.pdf';
  const inManual2026 =
    'https://www.in.gov/sos/elections/files/2026-Election-Administrators-Manual.FINAL.pdf';
  const bucket = createMemoryBucket();
  const fetcher = fakeFetcher(bucket, {});
  const ctx2027 = fixtureContext({ bucket, fetcher, now: new Date('2027-01-02T12:00:00Z') });
  const flPages = [flCourtStatute, flCalendar2026].map((source_url) => ({
    ...template,
    node: { ...template.node, source_url },
  }));
  const flRecords = [
    flCourtStatute,
    flMuniStatute,
    flOldStatute,
    flCourtStatute + '?v=1',
    flCourtStatute + '#sec',
    flCalendar2026,
  ].map((source_url) => row({ ...p, source_url }));
  await table(ctx2027, 's04-expand', 'elections', flRecords, 'FL');
  await table(ctx2027, 's05-deadlines', 'filing_tracks', [], 'FL');
  expect(
    (await previousRules(ctx2027, 'FL', flPages)).map((q) => q.node.source_url).sort(),
  ).toEqual([flCourtStatute, flMuniStatute]);
  // By 2028 the 2026 Florida Statutes compilation is two years old and must be excluded.
  expect(
    await previousRules({ ...ctx2027, now: new Date('2028-01-02T12:00:00Z') }, 'FL', flPages),
  ).toEqual([]);
  // Non-FL states never inherit the Florida Statutes exception.
  await table(
    ctx2027,
    's04-expand',
    'elections',
    [row({ ...p, source_url: flCourtStatute })],
    'ZZ',
  );
  await table(ctx2027, 's05-deadlines', 'filing_tracks', [], 'ZZ');
  expect(await previousRules(ctx2027, 'ZZ', flPages)).toEqual([]);
  // Genuine past-year editions (AL 2026 calendar, IN 2026 manual) remain excluded in 2027.
  for (const [st, url] of [
    ['AL', alCalendar2026],
    ['IN', inManual2026],
  ] as const) {
    await table(ctx2027, 's04-expand', 'elections', [row({ ...p, source_url: url })], st);
    await table(ctx2027, 's05-deadlines', 'filing_tracks', [], st);
    const pages = [{ ...template, node: { ...template.node, source_url: url } }];
    expect(await previousRules(ctx2027, st, pages)).toEqual([]);
  }
});
