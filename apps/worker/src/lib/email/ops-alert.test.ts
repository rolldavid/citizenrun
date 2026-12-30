import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { env } from 'node:process';
import { BRAND, EMAIL_MARK_STYLES, EMAIL_STYLES, createI18n } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { BYTES_PER_GB, COST_LINES } from '../../jobs/ops/cost-lines.ts';
import { testWorkerEnv } from '../../testing/env.ts';
import { renderOpsAlert } from './ops-alert.ts';

const { t } = createI18n();

const ENTITIES: Readonly<Record<string, string>> = {
  '&quot;': '"',
  '&#39;': "'",
  '&lt;': '<',
  '&gt;': '>',
  '&amp;': '&',
};

// Reverses escapeHtml, so an attribute value compares with the text it was made from.
function decode(text: string): string {
  return text.replace(/&(?:quot|#39|lt|gt|amp);/g, (entity) => ENTITIES[entity] ?? entity);
}

function styleValues(html: string): string[] {
  return [...html.matchAll(/style="([^"]*)"/g)].map((match) => decode(match[1] ?? ''));
}

const GOLDEN_DIR = new URL('./__golden__/', import.meta.url);

/**
 * Compares `actual` with the golden file `name`. The file is written only by a run with
 * UPDATE_GOLDEN=1 on the code it guards, and read by hand before it is committed.
 */
function expectGolden(name: string, actual: string): void {
  const file = new URL(name, GOLDEN_DIR);
  if (env['UPDATE_GOLDEN'] === '1') {
    mkdirSync(GOLDEN_DIR, { recursive: true });
    writeFileSync(file, actual);
    return;
  }
  if (!existsSync(file)) {
    throw new Error(`Golden file ${name} is missing; run the test once with UPDATE_GOLDEN=1`);
  }
  expect(actual, name).toBe(readFileSync(file, 'utf8'));
}

// A week with every section: more lines than fit, a section at zero and text that needs escaping.
const DATA_DIGEST = {
  kind: 'data_digest',
  values: {
    since: '2027-01-04',
    failures: 7,
    failure1: 'pipeline-crawl.yml · crawl: failure 2027-01-10',
    failure2: 'pipeline-crawl.yml · crawl: missed 2027-01-09',
    failure3: 'pipeline-nightly.yml · bundle: partial 2027-01-08',
    failure4: 'pipeline-crawl.yml · crawl: missed 2027-01-07',
    failure5: 'pipeline-filings.yml · filings: failure 2027-01-06',
    newBlockers: 2,
    newBlocker1: 'ZZ · Fixture courts & clerks <roster>',
    newBlocker2: 'US · Fixture national source',
    cleared: 0,
    received: 3,
    ownerOpen: 6,
    ownerEmailed: 1,
    ownerReceived: 0,
    owner1: 'ZZ · Fixture item one',
    owner2: 'ZZ · Fixture item two',
    owner3: 'ZZ · Fixture item three',
    owner4: 'ZZ · Fixture item four',
    owner5: 'ZZ · Fixture item five',
    link: 'https://admin.example.test/admin/data',
  },
  env: 'staging',
} as const;

const JOB_FAILED = {
  kind: 'job_failed',
  values: {
    queue: 'backup.check',
    jobId: '0195d2c4-0000-7000-8000-000000000001',
    errorClass: 'TypeError',
  },
  env: 'staging',
} as const;

describe('renderOpsAlert', () => {
  it('every style attribute is an EMAIL_STYLES member', () => {
    const { html } = renderOpsAlert(JOB_FAILED, t);
    const styles = styleValues(html);
    const members: string[] = Object.values(EMAIL_STYLES);
    expect(styles.length).toBeGreaterThan(0);
    for (const value of styles) {
      expect(members).toContain(value);
    }
    // Every element the layout draws carries its style: body, container, the lockup's, heading,
    // paragraph, rule and footer.
    expect(new Set(styles)).toEqual(
      new Set([
        EMAIL_STYLES.body,
        EMAIL_STYLES.container,
        ...Object.values(EMAIL_MARK_STYLES),
        EMAIL_STYLES.heading,
        EMAIL_STYLES.paragraph,
        EMAIL_STYLES.rule,
        EMAIL_STYLES.footer,
      ]),
    );
    // A style attribute that a quote inside it ended early would leave stray text behind.
    expect(html.match(/ style=/g)?.length).toBe(html.match(/style="[^"]*"/g)?.length);
  });

  it('values are escaped in the html and plain in the text', () => {
    const rendered = renderOpsAlert(
      { ...JOB_FAILED, values: { ...JOB_FAILED.values, queue: '<b>x</b>' } },
      t,
    );
    expect(rendered.html).toContain('&lt;b&gt;x&lt;/b&gt;');
    expect(rendered.html).not.toContain('<b>');
    expect(rendered.text).toContain('Job 0195d2c4-0000-7000-8000-000000000001 on <b>x</b> failed');
    expect(rendered.subject).toBe(
      `[${BRAND.displayName} staging] A job failed three times: <b>x</b>`,
    );
  });

  it('the html holds no img, no a and no remote url', () => {
    const { html } = renderOpsAlert(JOB_FAILED, t);
    expect(html).not.toMatch(/<img/i);
    expect(html).not.toMatch(/<a[\s>]/i);
    expect(html).not.toMatch(/https?:/i);
    expect(html).not.toMatch(/\bsrc=|\bhref=|url\(/i);
    expect(html.startsWith('<!doctype html><html lang="en">')).toBe(true);
  });

  it('the footer names the environment', () => {
    const footer = `Operational alert for the ${BRAND.displayName} staging environment.`;
    const rendered = renderOpsAlert(JOB_FAILED, t);
    expect(rendered.text).toBe(
      'Job 0195d2c4-0000-7000-8000-000000000001 on backup.check failed three times with ' +
        'TypeError. Further failures of this queue within the hour are not emailed.' +
        `\n\n${footer}\n`,
    );
    expect(rendered.html).toContain(`>${footer}</p>`);
  });

  it('a count renders without plural keys', () => {
    const rendered = renderOpsAlert(
      { kind: 'connections_high', values: { count: 80, max: 100 }, env: 'ci' },
      t,
    );
    expect(rendered.subject).toBe(`[${BRAND.displayName} ci] Database connections at 80`);
    expect(rendered.text.startsWith('80 of 100 database connections are in use.')).toBe(true);
  });

  it('the stuck items alert reads its count as text', () => {
    const rendered = renderOpsAlert(
      { kind: 'stuck_items', values: { what: 'moderation', count: 21 }, env: 'ci' },
      t,
    );
    expect(rendered.subject).toBe(`[${BRAND.displayName} ci] Items need attention: moderation`);
    expect(rendered.text.startsWith('21 items of moderation were stuck or overdue.')).toBe(true);
  });

  it('the alert of a clean-up that stopped itself says where, and how much it found', () => {
    const values = { place: 'incoming', found: 900, objects: 1200, threshold: 500 };
    const rendered = renderOpsAlert({ kind: 'sweep_stopped', values, env: 'ci' }, t);
    expect(rendered.subject).toBe(
      `[${BRAND.displayName} ci] The weekly clean-up of files stopped itself`,
    );
    expect(rendered.text.startsWith('In incoming/ the weekly clean-up found 900 of 1200')).toBe(
      true,
    );
  });

  it('the visitor reading alert says what was counted, with counts only', () => {
    const values = { value: 250_000, usual: 40_000, threshold: 200_000 };
    const email = (reading: 'list' | 'page') =>
      renderOpsAlert(
        { kind: 'visitor_reading_high', values: { ...values, reading }, env: 'ci' },
        t,
      );
    expect(email('list').subject).toBe(
      `[${BRAND.displayName} ci] Visitors are reading far more than usual`,
    );
    expect(email('list').text).toContain('250,000 rows of lists and search results');
    expect(email('page').text).toContain('250,000 units of office, candidate and record pages');
    for (const reading of ['list', 'page'] as const) {
      expect(email(reading).text).toContain('A usual day is 40,000');
      expect(email(reading).text).toContain('past 200,000');
    }
  });

  it('the degraded reads alert says which read failed, and in how many minutes', () => {
    const email = (read: 'last_good' | 'landing_failed') =>
      renderOpsAlert(
        { kind: 'reads_degraded', values: { read, minutes: 16, threshold: 15 }, env: 'ci' },
        t,
      );
    expect(email('last_good').subject).toBe(
      `[${BRAND.displayName} ci] Public pages are showing old or empty lists`,
    );
    expect(email('last_good').text).toContain('a public list of offices');
    expect(email('landing_failed').text).toContain('a part of the landing page');
    for (const read of ['last_good', 'landing_failed'] as const) {
      expect(email(read).text).toContain('In 16 minutes of today');
      expect(email(read).text).toContain('sent at 15 minutes');
    }
  });

  it('a null value reads not known yet', () => {
    const rendered = renderOpsAlert(
      { kind: 'dump_stale', values: { hoursSinceNewest: null }, env: 'ci' },
      t,
    );
    expect(rendered.text).toContain('Age in hours: not known yet.');
  });

  it('a value cannot replace the environment', () => {
    const rendered = renderOpsAlert(
      { kind: 'dump_stale', values: { hoursSinceNewest: 2, env: 'production' }, env: 'ci' },
      t,
    );
    expect(rendered.subject).toBe(`[${BRAND.displayName} ci] No recent database backup`);
  });

  it('a value named like an i18next option is only text', () => {
    const plain = renderOpsAlert(JOB_FAILED, t);
    for (const name of [
      'count',
      'lng',
      'context',
      'defaultValue',
      'keySeparator',
      'nsSeparator',
      'ns',
      'returnObjects',
      'appName',
    ]) {
      const rendered = renderOpsAlert(
        { ...JOB_FAILED, values: { ...JOB_FAILED.values, [name]: '#' } },
        t,
      );
      expect({ name, ...rendered }).toEqual({ name, ...plain });
    }
  });

  it('a value cannot replace the product name', () => {
    const rendered = renderOpsAlert(
      { kind: 'dump_stale', values: { hoursSinceNewest: 2, appName: 'Other' }, env: 'ci' },
      t,
    );
    expect(rendered.subject).toBe(`[${BRAND.displayName} ci] No recent database backup`);
  });

  it('the storage line reads gigabytes and dollars a month', () => {
    const rendered = renderOpsAlert(
      {
        kind: 'cost_projection',
        values: { line: 'storage', value: 700_000_000_000, projected: 1050, threshold: 1000 },
        env: 'staging',
      },
      t,
    );
    expect(rendered.subject).toBe(
      `[${BRAND.displayName} staging] Cost projection over threshold: storage`,
    );
    expect(rendered.text.split('\n')[0]).toBe(
      'The buckets hold 700 GB, projected to cost $10.50 a month, over the threshold of $10 a month.',
    );
  });

  it('each cost line reads its numbers in its units', () => {
    const body = (values: Record<string, string | number>): string =>
      renderOpsAlert({ kind: 'cost_projection', values, env: 'ci' }, t).text.split('\n')[0] ?? '';
    expect(body({ line: 'storage', value: BYTES_PER_GB, projected: 2, threshold: 1000 })).toBe(
      'The buckets hold 1 GB, projected to cost $0.02 a month, over the threshold of $10 a month.',
    );
    expect(
      body({
        line: 'upload_growth',
        value: 3_333_333_334,
        projected: 100_000_000_020,
        threshold: 100_000_000_000,
      }),
    ).toBe(
      'Uploads in the last 24 hours came to 3.33 GB, projected at 100 GB a month, over the ' +
        'threshold of 100 GB a month.',
    );
    expect(body({ line: 'email_month', value: 800, projected: 2400, threshold: 2400 })).toBe(
      '800 emails were sent so far this month (UTC), projected at 2,400 for the month, at or ' +
        'over the threshold of 2,400 emails a month.',
    );
    expect(body({ line: 'email_day', value: 80, projected: 80, threshold: 80 })).toBe(
      '80 emails were sent yesterday (UTC), at or over the threshold of 80 emails a day.',
    );
    expect(body({ line: 'signin_ceiling', value: 1000, projected: 1000, threshold: 1000 })).toBe(
      '1,000 sign-in code emails were sent in one UTC day, at or over the threshold of 1,000 a day.',
    );
    // 70,000 on day 10 of 30 projects 210,000; 80% of the 85,000 cap is 68,000.
    expect(body({ line: 'geocoding', value: 70_000, projected: 210_000, threshold: 68_000 })).toBe(
      '70,000 geocoding requests were made so far this month (UTC), projected at 210,000 for the ' +
        'month, at or over the threshold of 68,000 requests a month.',
    );
    // A projection that is not whole reads as a whole count.
    expect(body({ line: 'geocoding', value: 22_667, projected: 68_001.4, threshold: 68_000 })).toBe(
      '22,667 geocoding requests were made so far this month (UTC), projected at 68,001 for the ' +
        'month, at or over the threshold of 68,000 requests a month.',
    );
    expect(body({ line: 'geocoding_day', value: 2240, projected: 2240, threshold: 2240 })).toBe(
      '2,240 geocoding requests were made yesterday (UTC), at or over the threshold of 2,240 ' +
        'requests a day.',
    );
    expect(body({ line: 'tile_builds', value: 50_001, projected: 50_001, threshold: 50_000 })).toBe(
      '50,001 map tiles were built yesterday (UTC), over the threshold of 50,000 tiles a day.',
    );
    // 4,000,000 micro-USD is 400 cents; 4,004,999 rounds to 400 cents and 5,000,000 is the $5 cap.
    expect(
      body({ line: 'labels', value: 4_004_999, projected: 4_004_999, threshold: 5_000_000 }),
    ).toBe(
      'The labels spend settled this month (UTC) is $4, at or over 80% of the monthly cap of $5.',
    );
    expect(
      body({ line: 'labels', value: 4_125_000, projected: 4_125_000, threshold: 5_000_000 }),
    ).toBe(
      'The labels spend settled this month (UTC) is $4.13, at or over 80% of the monthly cap of $5.',
    );
    // $2.15 on day 10 of 30 projects $6.45, over 80% of an $8 budget, $6.40; amounts are dollars.
    expect(body({ line: 'ai_worker', value: 2.15, projected: 6.45, threshold: 6.4 })).toBe(
      "The worker's AI spend this month (UTC) is $2.15, projected at $6.45 for the month, over " +
        'the threshold of $6.40.',
    );
    expect(
      body({
        line: 'chat_storage',
        value: 201_500_000_000,
        projected: 201_500_000_000,
        threshold: 200_000_000_000,
      }),
    ).toBe('The photos, videos and files of chats take 201.5 GB, over the threshold of 200 GB.');
    expect(
      body({
        line: 'chat_account_storage',
        value: 2_250_000_000,
        projected: 2_250_000_000,
        threshold: 2_000_000_000,
        userId: 'fixture-id',
        accounts: 3,
      }),
    ).toBe(
      'The photos, videos and files that account fixture-id sent in chats take 2.25 GB, over the ' +
        'threshold of 2 GB for one account. Accounts over it: 3.',
    );
  });

  it('every cost line has a body with its units', () => {
    // The job's lines, the API's same-day sign-in alert and the labels line of J-ai.ledger-sync.
    const lines = [...COST_LINES.map((line) => line.line), 'signin_ceiling', 'labels'];
    for (const line of lines) {
      const { text } = renderOpsAlert(
        {
          kind: 'cost_projection',
          values: { line, value: 1, projected: 1, threshold: 1 },
          env: 'ci',
        },
        t,
      );
      expect({ line, generic: text.startsWith(`${line} is at `) }).toEqual({
        line,
        generic: false,
      });
    }
  });

  it('a line with no body of its own reads the numbers as sent', () => {
    const rendered = renderOpsAlert(
      {
        kind: 'cost_projection',
        values: { line: 'other', value: 5, projected: 7, threshold: 6 },
        env: 'ci',
      },
      t,
    );
    expect(rendered.text.split('\n')[0]).toBe(
      'other is at 5 and projected at 7, over its threshold of 6.',
    );
  });

  it('renders the size alert', () => {
    const rendered = renderOpsAlert(
      { kind: 'db_size_high', values: { gb: 15, pct: '30%' }, env: 'staging' },
      t,
    );
    expect(rendered.subject).toBe(`[${BRAND.displayName} staging] The database passed 15 GB`);
    expect(rendered.text.split('\n')[0]).toBe('The database is 15 GB, 30% of the volume.');
    for (const part of [rendered.subject, rendered.text, rendered.html]) {
      expect(part).not.toContain('{{');
      expect(part).not.toContain('opsAlert');
    }
    const tenths = renderOpsAlert(
      { kind: 'db_size_high', values: { gb: 15.3, pct: '31%' }, env: 'ci' },
      t,
    );
    expect(tenths.text.split('\n')[0]).toBe('The database is 15.3 GB, 31% of the volume.');
  });

  it('renders the logging-paused alert', () => {
    const rendered = renderOpsAlert(
      {
        kind: 'db_logging_paused',
        values: { flag: 'feed_features_on', pct: '70%' },
        env: 'staging',
      },
      t,
    );
    expect(rendered.subject).toBe(
      `[${BRAND.displayName} staging] Feed logging paused: feed_features_on`,
    );
    expect(rendered.text.split('\n')[0]).toBe(
      'The database reached 70% of the volume, so feed_features_on was turned off. Turn it back on in the admin app-flags screen once space is freed.',
    );
    for (const part of [rendered.subject, rendered.text, rendered.html]) {
      expect(part).not.toContain('{{');
      expect(part).not.toContain('opsAlert');
    }
  });

  it('renders the partition alert', () => {
    const rendered = renderOpsAlert(
      { kind: 'partition_missing', values: { table: 'feed_events' }, env: 'staging' },
      t,
    );
    expect(rendered.subject).toBe(
      `[${BRAND.displayName} staging] Next month's partition is missing: feed_events`,
    );
    expect(rendered.text.split('\n')[0]).toBe(
      "partitions.ensure could not create next month's partition of feed_events. Inserts fail at the turn of the month without it.",
    );
    for (const part of [rendered.subject, rendered.text, rendered.html]) {
      expect(part).not.toContain('{{');
      expect(part).not.toContain('opsAlert');
    }
  });

  it('renders the bundle alerts', () => {
    const bundleId = '0195d2c4-0000-7000-8000-000000000002';
    const version = '20270115T060000Z-full';
    const cases = [
      { kind: 'bundle_stale', values: { hoursSince: 49 }, shows: '49' },
      { kind: 'bundle_rejected', values: { bundleId, version, gate: 'checksums' }, shows: version },
      { kind: 'bundle_held', values: { bundleId, version }, shows: version },
    ] as const;
    for (const { kind, values, shows } of cases) {
      const rendered = renderOpsAlert({ kind, values, env: 'staging' }, t);
      expect(rendered.subject.startsWith(`[${BRAND.displayName} staging] `), kind).toBe(true);
      expect(rendered.subject, kind).toContain(shows);
      for (const part of [rendered.subject, rendered.text, rendered.html]) {
        expect(part, kind).not.toContain('{{');
        expect(part, kind).not.toContain('opsAlert');
      }
    }
    const late = renderOpsAlert(
      {
        kind: 'lane_late',
        values: { lane: 'people', hoursSince: 4, version, reason: 'rejected by references' },
        env: 'staging',
      },
      t,
    );
    expect(late.subject).toContain('New people data not live for 4 hours');
    expect(late.text).toContain(
      `The newest edition with it is ${version}: rejected by references.`,
    );
    expect(
      renderOpsAlert({ kind: 'bundle_stale', values: { hoursSince: 49 }, env: 'staging' }, t).text,
    ).toContain('No full data bundle has loaded for 49 hours.');
    expect(
      renderOpsAlert(
        { kind: 'bundle_rejected', values: { bundleId, version, gate: 'checksums' }, env: 'ci' },
        t,
      ).text,
    ).toContain(`Bundle ${version} failed the gate checksums. The last good data stays loaded.`);
    expect(
      renderOpsAlert({ kind: 'bundle_held', values: { bundleId, version }, env: 'ci' }, t).subject,
    ).toBe(`[${BRAND.displayName} ci] Bundle ${version} waits for approval`);
  });

  it('renders the pipeline job alarm alert', () => {
    const rendered = renderOpsAlert(
      {
        kind: 'pipeline_job_alarm',
        values: {
          workflow: 'pipeline-results.yml',
          job: 'results (TX, weekly)',
          reason: 'failed',
          conclusion: 'failure',
          hoursSince: 31,
        },
        env: 'staging',
      },
      t,
    );
    expect(rendered.subject).toBe(
      `[${BRAND.displayName} staging] Pipeline job alarm: pipeline-results.yml (results (TX, weekly))`,
    );
    expect(rendered.text).toContain(
      'Scheduled job results (TX, weekly) in pipeline-results.yml raised failed (last conclusion: failure; hours since last success: 31).',
    );
    for (const part of [rendered.subject, rendered.text, rendered.html]) {
      expect(part).not.toContain('{{');
      expect(part).not.toContain('opsAlert');
    }
  });

  it('renders the model rejected alert', () => {
    const rendered = renderOpsAlert(
      {
        kind: 'model_rejected',
        values: { name: 'feed_engage', version: '20270104-aaaaaaa', reason: 'parity_failed' },
        env: 'staging',
      },
      t,
    );
    expect(rendered.subject).toBe(
      `[${BRAND.displayName} staging] Model feed_engage 20270104-aaaaaaa rejected`,
    );
    expect(rendered.text.split('\n')[0]).toBe('The model failed registration: parity_failed.');
    for (const part of [rendered.subject, rendered.text, rendered.html]) {
      expect(part).not.toContain('{{');
      expect(part).not.toContain('opsAlert');
    }
  });

  it('renders the push credentials alert', () => {
    const rendered = renderOpsAlert(
      { kind: 'push_credentials', values: {}, env: testWorkerEnv().envLabel },
      t,
    );
    expect(rendered.subject).toBe(`[${BRAND.displayName} ci] Push credentials rejected`);
    expect(rendered.text.split('\n')[0]).toBe(
      "The push service rejected the app's credentials. Check the APNs key and the FCM key in EAS.",
    );
    for (const part of [rendered.subject, rendered.text, rendered.html]) {
      expect(part).not.toContain('{{');
      expect(part).not.toContain('opsAlert');
    }
  });

  it('renders the moderation digest with the record counts', () => {
    const rendered = renderOpsAlert(
      {
        kind: 'moderation_digest',
        values: {
          reports: 0,
          heldMedia: 0,
          heldText: 0,
          claims: 0,
          filings: 4,
          fieldReports: 2,
          removals: 1,
          links: 0,
          recordReports: 3,
          recordReportsOverdue: 1,
          recordHolds: 2,
        },
        env: 'staging',
      },
      t,
    );
    expect(rendered.subject).toBe(`[${BRAND.displayName} staging] Moderation queue`);
    expect(rendered.text.split('\n')[0]).toBe(
      'Open reports: 0. Held media: 0. Held text: 0. Pending claims: 0. Unmatched filings: 4. Field reports: 2. Removal requests: 1. Pending links: 0. Record reports: 3. Overdue record reports: 1. Active record holds: 2.',
    );
    for (const part of [rendered.subject, rendered.text, rendered.html]) {
      expect(part).not.toContain('{{');
      expect(part).not.toContain('opsAlert');
    }
  });

  it('adds one line to both digests while the data engine is off or catches up', () => {
    const lines = (
      kind: 'moderation_digest' | 'data_digest',
      values: Record<string, string | number>,
    ) => renderOpsAlert({ kind, values, env: 'staging' }, t).text;
    for (const kind of ['moderation_digest', 'data_digest'] as const) {
      expect(lines(kind, { engine: 'off', engineSince: '2027-01-10' })).toContain(
        'The data engine is off since 2027-01-10. New data stops coming in until it is turned on again.',
      );
      expect(
        lines(kind, {
          engine: 'catching_up',
          engineSince: '2027-01-10',
          engineDone: 3,
          engineTotal: 8,
        }),
      ).toContain('and runs what was missed: 3 of 8 done.');
      expect(lines(kind, {})).not.toContain('data engine');
    }
  });

  it('data digest body', () => {
    const rendered = renderOpsAlert(DATA_DIGEST, t);
    expectGolden('ops-alert-data-digest.subject.txt', rendered.subject);
    expectGolden('ops-alert-data-digest.txt', rendered.text);
    expectGolden('ops-alert-data-digest.html', rendered.html);
    expect(rendered.subject).toBe(
      `[${BRAND.displayName} staging] Data collection: the week since 2027-01-04`,
    );
    // Escaped once in the html, plain in the text.
    expect(rendered.html).toContain('Fixture courts &amp; clerks &lt;roster&gt;');
    expect(rendered.html).not.toContain('&amp;amp;');
    expect(rendered.html).not.toContain('&amp;lt;');
    expect(rendered.text).toContain('- ZZ · Fixture courts & clerks <roster>');
    // Five lines and the count left out; a section at zero says nothing new.
    expect(rendered.text).toContain('- and 2 more');
    expect(rendered.text).toContain(
      'Things that cleared, such as sources that came back: 0\nNothing new.',
    );
    expect(rendered.text).toContain('Waiting on you: 6 open, 1 emailed');
    for (const part of [rendered.subject, rendered.text, rendered.html]) {
      expect(part).not.toContain('{{');
      expect(part).not.toContain('opsAlert');
    }
  });

  it('an empty data digest says nothing new in every section', () => {
    const rendered = renderOpsAlert(
      {
        kind: 'data_digest',
        values: {
          since: '2027-01-04',
          failures: 0,
          newBlockers: 0,
          cleared: 0,
          received: 0,
          ownerOpen: 0,
          ownerEmailed: 0,
          ownerReceived: 0,
          link: 'https://admin.example.test/admin/data',
        },
        env: 'ci',
      },
      t,
    );
    expect(rendered.text.match(/^Nothing new\.$/gm)).toHaveLength(5);
    expect(rendered.text).toContain(
      'Everything is on the Data page: https://admin.example.test/admin/data',
    );
    expect(rendered.text).not.toContain('- ');
  });

  it('a digest line beyond the fifth is never printed', () => {
    const rendered = renderOpsAlert(
      { ...DATA_DIGEST, values: { ...DATA_DIGEST.values, failure6: 'fixture sixth line' } },
      t,
    );
    expect(rendered.text).not.toContain('fixture sixth line');
  });
});
