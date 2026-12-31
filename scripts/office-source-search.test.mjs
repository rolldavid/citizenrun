import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import test from 'node:test';
import {
  EXCLUDED_DISCOVERY_DOMAINS,
  RESULTS,
  buildExaSearchRequestBody,
  deduplicateSearchQueue,
  evaluateFreeFirstGate,
  isPaidSearchPaused,
  isRecurringPaidJobDisabled,
  promoteVerifiedOriginToWeeklyWatch,
  reconcileMillLedger,
  reconcilePairedTrialOutcomes,
  runSearch,
  validateDiscoveredUrl,
} from './office-source-search.mjs';

const city = { state: 'MI', government: 'City of Example', topic: 'roster' };
const town = { state: 'MA', government: 'Example County', topic: 'filing' };
const library = {
  state: 'IL',
  government: 'Example Public Library',
  topic: 'library',
  family: 'library-board',
  cycle: '2027',
};
const env = { EXA_API_KEY: 'fixture', EXA_PAID_APPROVED: 'true' };
const pausedEnv = { EXA_API_KEY: 'fixture' };
const one = {
  planned: 1,
  skipped: 0,
  executed: 0,
  maxSearches: 2,
  resultsPerRequest: 10,
  paidPaused: false,
  recurringPaidDisabled: true,
  litePerRequestUsd: '0.004',
  budgetUsd: '0.008',
  estimatedMaxUsd: '0.004',
};

function batch(t, rows = [city]) {
  const dir = mkdtempSync(join(tmpdir(), 'office-search-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const input = join(dir, 'reviewed.json');
  const output = join(dir, 'leads.json');
  const args = ['--input', input, '--output', output, '--max-searches', '2'];
  writeFileSync(input, JSON.stringify(rows));
  return { dir, input, output, args, live: [...args, '--execute'] };
}

test('dry-run is local, shared pause blocks execution by default, and CI/cron/missing key cannot execute', async (t) => {
  const { output, args, live } = batch(t);
  let calls = 0;
  const request = () => {
    calls++;
  };
  assert.equal(isPaidSearchPaused({}), true);
  assert.equal(isPaidSearchPaused(pausedEnv), true);
  assert.equal(isPaidSearchPaused({ ...env, EXA_PAID_PAUSED: 'true' }), true);
  assert.equal(isRecurringPaidJobDisabled(), true);

  assert.deepEqual(await runSearch(args, env, request), one);
  assert.deepEqual(await runSearch(args, pausedEnv, request), { ...one, paidPaused: true });

  for (const vars of [
    {},
    pausedEnv,
    { ...env, EXA_PAID_PAUSED: 'true' },
    { ...env, CI: 'true' },
    { ...env, GITHUB_ACTIONS: 'true' },
    { ...env, CRON: '1' },
    { ...env, SCHEDULED_JOB: '1' },
    { EXA_API_KEY: ' ', EXA_PAID_APPROVED: 'true' },
  ]) {
    await assert.rejects(runSearch(live, vars, request));
  }
  assert.equal(calls, 0);
  assert.equal(existsSync(output), false);
});

test('CLI reports only aggregate counts and pricing, stays silent in CI and refuses outputs inside version control', async (t) => {
  const { dir, output, args, live } = batch(t);
  const cli = join(import.meta.dirname, 'office-source-search.mjs');
  const dry = spawnSync(process.execPath, [cli, ...args], { env: {}, encoding: 'utf8' });
  assert.equal(dry.status, 0);
  assert.equal(dry.stderr, '');
  assert.deepEqual(JSON.parse(dry.stdout), { ...one, paidPaused: true });
  const ci = spawnSync(process.execPath, [cli, ...live], { env: { CI: 'true' }, encoding: 'utf8' });
  assert.equal(ci.status, 1);
  assert.equal(ci.stdout + ci.stderr, '');
  writeFileSync(join(dir, '.git'), 'fixture');
  let calls = 0;
  await assert.rejects(
    runSearch(live, env, () => {
      calls++;
    }),
  );
  assert.equal(calls, 0);
  assert.equal(existsSync(output), false);
});

test('refuses bad flags, oversized batches, non-government searches and arbitrary query fields before spending', async (t) => {
  const { input, output, args, live } = batch(t);
  let calls = 0;
  const blocked = async (flags) =>
    assert.rejects(
      runSearch(flags, env, () => {
        calls++;
      }),
    );
  for (const cap of ['0', '11', '1.5', '03', 'NaN'])
    await blocked([...args.slice(0, -1), cap, '--execute']);
  await blocked([...args.slice(0, -2), '--execute']);
  await blocked([...live, '--execute']);
  await blocked([...live, '--url', 'https://example.test']);
  for (const rows of [
    [city, city],
    [city, town, { ...town, topic: 'votes' }],
    { city },
    [null],
    [city, { ...town, state: 'ZZ' }],
    [{ ...city, topic: 'contact' }],
    [{ ...city, topic: 1 }],
    [{ ...city, government: 'State of Texas' }],
    [{ ...city, email: 'fixture' }],
    ...[
      'Fixture Person',
      'City of Example\nextra',
      'City of Example, Other',
      'City of Example Contact List',
      'Example E-mail Addresses County',
      'City of Example Names',
      'City of Example Incumbent',
      'City of Example Party Chair',
      'City of Example Candidate Profile',
      'City of Example 1234567',
      'County of fixture@example.test',
      'City of Example https://example.test',
    ].map((government) => [{ ...city, government }]),
  ]) {
    writeFileSync(input, JSON.stringify(rows));
    await blocked(live);
  }
  writeFileSync(input, ' '.repeat(32769));
  await blocked(live);
  assert.equal(calls, 0);
  assert.equal(existsSync(output), false);
});

test('sends 10-result Lite gov_doc query (.gov/.us) and writes only approved links to an exclusive private file', async (t) => {
  const { output, live } = batch(t);
  let calls = 0;
  const request = (url, options) => {
    calls++;
    assert.equal(url, 'https://api.exa.ai/search');
    assert.equal(options.method, 'POST');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers['x-api-key'], 'fixture');
    assert.deepEqual(JSON.parse(options.body), {
      query: '"City of Example" Michigan elected officials roster',
      type: 'lite',
      includeDomains: ['.gov', '.us'],
      contents: { text: false, highlights: false },
      numResults: 10,
    });
    return globalThis.Response.json({
      results: [
        { url: 'https://example.gov/council', title: 'discarded', text: 'discarded' },
        { url: 'https://example.gov/council' },
        { url: 'https://ci.example.mi.us/council' },
        { url: 'https://livedemocracy.us/example' },
        { url: 'https://example.gov.invalid/council' },
        { url: 'https://example.test@dept.example.gov/private' },
        { url: 'https://dept.example.gov/meetings.pdf' },
      ],
    });
  };
  assert.deepEqual(await runSearch(live, env, request), { ...one, executed: 1 });
  assert.equal(statSync(output).mode & 0o777, 0o600);
  await assert.rejects(runSearch(live, env, request));
  assert.equal(calls, 1);
  assert.deepEqual(JSON.parse(readFileSync(output, 'utf8')), {
    complete: true,
    leads: [
      {
        ...city,
        urls: [
          'https://example.gov/council',
          'https://ci.example.mi.us/council',
          'https://dept.example.gov/meetings.pdf',
        ],
      },
    ],
  });
});

test('separates district_site search from gov_doc so library/school/fire .org/.com/.info/.edu sites are retained while private DBs stay blocked', async (t) => {
  const { output, live } = batch(t, [library]);
  let seenBody = null;
  const request = (_url, options) => {
    seenBody = JSON.parse(options.body);
    return globalThis.Response.json({
      results: [
        { url: 'https://examplelibrary.org/board-of-trustees' },
        { url: 'https://examplelibrary.com/index.asp?SEC=1234' },
        { url: 'https://examplelibrary.info/trustees' },
        { url: 'https://examplelibrary.edu/board' },
        { url: 'https://ballotpedia.org/Example_Library' },
        { url: 'https://livedemocracy.us/library' },
        { url: 'https://citydirectory.us/library' },
        { url: 'https://countyportal.us/library' },
        { url: 'https://boarddocs.com/il/example' },
        { url: 'https://examplelibrary.org/board?api_key=secret' },
      ],
    });
  };
  const result = await runSearch(live, env, request);
  assert.equal(result.executed, 1);
  assert.equal(seenBody.type, 'lite');
  assert.equal(seenBody.numResults, 10);
  assert.equal(seenBody.includeDomains, undefined);
  assert.deepEqual(seenBody.excludeDomains, [...EXCLUDED_DISCOVERY_DOMAINS]);
  assert.deepEqual(JSON.parse(readFileSync(output, 'utf8')), {
    complete: true,
    leads: [
      {
        ...library,
        urls: [
          'https://examplelibrary.org/board-of-trustees',
          'https://examplelibrary.com/index.asp?SEC=1234',
          'https://examplelibrary.info/trustees',
          'https://examplelibrary.edu/board',
        ],
      },
    ],
  });
});

test('refuses malformed, oversized, redirected or failed responses and never retries', async (t) => {
  for (const response of [
    globalThis.Response.redirect('https://example.test/redirect'),
    new globalThis.Response(null, { status: 429 }),
    globalThis.Response.json({ results: [{ url: 12 }] }),
    globalThis.Response.json({ results: Array(RESULTS + 1).fill({ url: 'https://example.gov/' }) }),
    globalThis.Response.json({ results: [], padding: 'x'.repeat(131073) }),
    new globalThis.Response('invalid', { headers: { 'content-type': 'application/json' } }),
  ]) {
    const { live, output } = batch(t, [city, town]);
    let calls = 0;
    await assert.rejects(
      runSearch(live, env, () => {
        calls++;
        return response;
      }),
    );
    assert.equal(calls, 1);
    assert.deepEqual(JSON.parse(readFileSync(output, 'utf8')), { complete: false, leads: [] });
  }
});

test('keeps completed searches on a transport failure with no unsafe or parameterized secret URLs', async (t) => {
  const { live, output } = batch(t, [city, town]);
  let calls = 0;
  await assert.rejects(
    runSearch(live, env, () => {
      if (++calls === 2) throw new Error('fixture failure');
      return globalThis.Response.json({
        results: [
          'http://example.gov',
          'https://example.gov:8080/',
          'https://example.gov/?key=bad',
          'https://example.gov/path#details',
          'file:///example.gov',
        ].map((url) => ({ url })),
      });
    }),
  );
  assert.equal(calls, 2);
  assert.deepEqual(JSON.parse(readFileSync(output, 'utf8')), {
    complete: false,
    leads: [{ ...city, urls: [] }],
  });
});

test('zero requests after review or empty input need no key and never reserve an output', async (t) => {
  const { dir, input, output, args } = batch(t);
  const prior = join(dir, 'past.json');
  writeFileSync(
    prior,
    JSON.stringify({
      complete: true,
      leads: [{ ...city, government: 'CITY OF EXAMPLE', urls: ['https://example.gov/'] }],
    }),
  );
  const flags = [...args.slice(0, -1), '0', '--reviewed-prior', prior];
  const none = {
    ...one,
    planned: 0,
    skipped: 1,
    maxSearches: 0,
    paidPaused: true,
    budgetUsd: '0.000',
    estimatedMaxUsd: '0.000',
  };
  const noSearch = () => assert.fail('unexpected request');
  assert.deepEqual(await runSearch(flags, {}, noSearch), none);
  assert.deepEqual(await runSearch([...flags, '--execute'], {}, noSearch), none);
  writeFileSync(input, '[]');
  assert.deepEqual(await runSearch([...args.slice(0, -1), '0'], {}, noSearch), {
    ...none,
    skipped: 0,
  });
  assert.equal(existsSync(output), false);
});

test('a reviewed prior receipt skips only matching successful state, government and topic triples', async (t) => {
  const rows = [
    city,
    town,
    { ...city, state: 'MA' },
    { ...city, topic: 'api' },
    { ...city, government: 'City of Sample' },
  ];
  const { dir, output, args } = batch(t, rows);
  const prior = join(dir, 'prior.json');
  const receipt = {
    complete: false,
    leads: [
      { ...city, urls: ['https://example.gov/roster'] },
      { ...town, urls: [] },
    ],
  };
  writeFileSync(prior, JSON.stringify(receipt));
  const flags = [...args.slice(0, -1), '4', '--reviewed-prior', prior];
  let calls = 0;
  const request = () => {
    calls++;
    return globalThis.Response.json({ costDollars: { total: 0.004 }, results: [] });
  };
  const budget = {
    ...one,
    planned: 4,
    skipped: 1,
    maxSearches: 4,
    paidPaused: true,
    budgetUsd: '0.016',
    estimatedMaxUsd: '0.016',
  };
  assert.deepEqual(await runSearch(flags, {}, request), budget);
  assert.equal(calls, 0);
  assert.deepEqual(await runSearch([...flags, '--execute'], env, request), {
    ...budget,
    paidPaused: false,
    executed: 4,
  });
  assert.equal(calls, 4);
  assert.deepEqual(JSON.parse(readFileSync(output, 'utf8')), {
    complete: true,
    leads: rows.slice(1).map((row) => ({ ...row, urls: [] })),
  });
  assert.deepEqual(JSON.parse(readFileSync(prior, 'utf8')), receipt);
});

test('keeps the hard ten-request ceiling and sends only fixed discovery topics without text or highlights', async (t) => {
  const topics = [
    'api',
    'bulk',
    'party-seats',
    'party-terms',
    'terms',
    'roster',
    'pay',
    'election',
    'votes',
    'powers',
  ];
  const { args, output } = batch(
    t,
    topics.map((topic) => ({ ...city, topic })),
  );
  const flags = [...args.slice(0, -1), '10', '--execute'];
  const queries = [];
  const result = await runSearch(flags, env, (_url, options) => {
    const body = JSON.parse(options.body);
    queries.push(body.query);
    assert.equal(body.type, 'lite');
    assert.equal(body.numResults, 10);
    assert.deepEqual(body.includeDomains, ['.gov', '.us']);
    assert.deepEqual(body.contents, { text: false, highlights: false });
    return globalThis.Response.json({
      results: [
        { url: 'https://example.gov/fixture' },
        { url: 'https://example.gov/data', title: 'fixture', highlights: ['discarded'] },
        { url: 'https://example.org/search' },
      ],
    });
  });
  assert.equal(result.executed, 10);
  assert.equal(result.estimatedMaxUsd, '0.040');
  assert.equal(result.budgetUsd, '0.040');
  assert.equal(new Set(queries).size, 10);
  assert.match(queries[0], /API/u);
  assert.match(queries[1], /bulk/u);
  assert.match(queries[2], /allocation/u);
  assert.match(queries[3], /appointments/u);
  assert.match(queries[4], /term start/u);
  assert.doesNotMatch(readFileSync(output, 'utf8'), /fixture|discarded|\.org/u);
});

test('refuses untrusted prior receipts, tracked paths and symlinks before any request', async (t) => {
  const { dir, input, output, live } = batch(t);
  const prior = join(dir, 'prior.json');
  let calls = 0;
  const request = () => {
    calls++;
    return globalThis.Response.json({ results: [] });
  };
  const flags = [...live, '--reviewed-prior', prior];
  const lead = { ...city, urls: ['https://example.gov/'] };
  for (const bad of [
    { complete: 'yes', leads: [lead] },
    { complete: true, leads: [{ ...lead, urls: ['https://example.gov/?secret=x'] }] },
    { complete: true, leads: [{ ...lead, urls: ['https://example.org/'] }] },
    { complete: true, leads: [{ ...lead, query: 'unsafe' }] },
    { complete: true, leads: [{ ...lead, government: 'An Example' }] },
    { complete: true, leads: [null] },
    { complete: true, leads: [], key: 'unsafe' },
    { complete: true, leads: [{ ...lead, urls: Array(RESULTS + 1).fill('https://example.gov/') }] },
  ]) {
    writeFileSync(prior, JSON.stringify(bad));
    await assert.rejects(runSearch(flags, env, request));
  }
  writeFileSync(prior, JSON.stringify({ complete: true, leads: [] }));
  const link = join(dir, 'link.json');
  symlinkSync(prior, link);
  await assert.rejects(runSearch([...live, '--reviewed-prior', link], env, request));
  await assert.rejects(
    runSearch([...live, '--reviewed-prior', prior, '--reviewed-prior', prior], env, request),
  );
  const inside = batch(t);
  writeFileSync(join(inside.dir, '.git'), 'fixture');
  const tracked = join(inside.dir, 'reviewed.json');
  writeFileSync(tracked, JSON.stringify({ complete: true, leads: [] }));
  await assert.rejects(runSearch([...live, '--reviewed-prior', tracked], env, request));
  symlinkSync(input, join(dir, 'linked-input.json'));
  await assert.rejects(
    runSearch(['--input', join(dir, 'linked-input.json'), ...live.slice(2)], env, request),
  );
  assert.equal(calls, 0);
  assert.equal(existsSync(output), false);
});

test('unexpected pricing stops the batch after one attempt with no retries and only completed leads saved', async (t) => {
  for (const cost of [{ total: 0.007 }, { total: -1 }, { total: '0.004' }, null]) {
    const { live, output } = batch(t, [city, town]);
    let calls = 0;
    await assert.rejects(
      runSearch(live, env, () => {
        calls++;
        return globalThis.Response.json({
          costDollars: cost,
          results: [{ url: 'https://example.gov/' }],
        });
      }),
    );
    assert.equal(calls, 1);
    assert.deepEqual(JSON.parse(readFileSync(output, 'utf8')), { complete: false, leads: [] });
  }
});

test('never starts a paid batch before reserving its external output', async (t) => {
  const source = batch(t);
  const dest = batch(t);
  writeFileSync(join(dest.dir, '.git'), 'fixture');
  const linked = join(source.dir, 'repo');
  symlinkSync(dest.dir, linked, 'dir');
  for (const output of [dest.output, join(linked, 'leads.json'), source.input]) {
    let calls = 0;
    await assert.rejects(
      runSearch(
        ['--input', source.input, '--max-searches', '1', '--execute', '--output', output],
        env,
        () => {
          calls++;
        },
      ),
    );
    assert.equal(calls, 0);
  }
  assert.equal(existsSync(dest.output), false);
  assert.deepEqual(JSON.parse(readFileSync(source.input, 'utf8')), [city]);
});

test('does not expose request details in errors and retains completed links after a failed attempt', async (t) => {
  const { live, output } = batch(t, [city, town]);
  let calls = 0;
  await assert.rejects(
    runSearch(live, env, () => {
      if (++calls === 2) throw new Error('fixture private failure');
      return globalThis.Response.json({ results: [{ url: 'https://example.gov/data' }] });
    }),
    (err) => {
      assert.doesNotMatch(err.message, /fixture|private/u);
      assert.match(err.message, /billable/u);
      return true;
    },
  );
  assert.equal(calls, 2);
  assert.deepEqual(JSON.parse(readFileSync(output, 'utf8')), {
    complete: false,
    leads: [{ ...city, urls: ['https://example.gov/data'] }],
  });
});

test('CR-23 free-first gate, deduplication, weekly watch promotion, paired trials, and mill ledger', () => {
  // Off-domain results require authority proof before entering weekly watch
  const unproved = promoteVerifiedOriginToWeeklyWatch([], {
    ...library,
    url: 'https://www.examplelibrary.org/board',
  });
  assert.equal(unproved.accepted, false);
  assert.equal(unproved.reason, 'off_domain_requires_authority_proof');

  const proved = promoteVerifiedOriginToWeeklyWatch([], {
    ...library,
    url: 'https://www.examplelibrary.org/board',
    authorityProof: 'linked from village clerk official directory',
    verifiedOn: '2026-12-30',
  });
  assert.equal(proved.accepted, true);
  assert.equal(proved.entry.bareHost, 'examplelibrary.org');
  assert.equal(proved.entry.watchCadence, 'weekly_direct');
  assert.equal(proved.entry.recurringPaidEnabled, false);

  // Deduplicates across authority, family, and cycle + suppresses watch-covered keys
  const watchKeys = new Set(proved.watch.map((w) => w.key));
  const dedup = deduplicateSearchQueue(
    [
      library,
      { ...city, family: 'county-roster', cycle: '2026' },
      { ...city, government: 'CITY OF EXAMPLE', family: 'county-roster', cycle: '2026' },
    ],
    watchKeys,
  );
  assert.equal(dedup.watchCovered.length, 1);
  assert.equal(dedup.duplicates.length, 1);
  assert.equal(dedup.kept.length, 1);

  // Free-first gate: landowner-only held, failed reader -> repair, unchecked free -> reread, pause active
  assert.equal(evaluateFreeFirstGate({ ...city, landownerOnly: true }).action, 'hold_ineligible');
  assert.equal(evaluateFreeFirstGate({ ...city, readerFailed: true }).action, 'repair_reader');
  assert.equal(evaluateFreeFirstGate(city).action, 'reread_free');
  const fullFree = {
    canonicalUrl: true,
    bareHost: true,
    parentLinks: true,
    ordinarySearch: true,
    publicRecords: true,
  };
  assert.equal(evaluateFreeFirstGate({ ...city, freePathsChecked: fullFree }).action, 'paused');
  assert.equal(
    evaluateFreeFirstGate({ ...city, freePathsChecked: fullFree }, { paidPaused: false }).action,
    'queue_paid_lite_exception',
  );

  // Verified 106 Lite + 82 Auto paired outcomes & 966-call / 4920-mill ledger reconciliation
  const hardRows = Array.from({ length: 70 }, (_, i) => ({
    case: `H${i}`,
    group: 'paired',
    ordinary: i < 13 ? '1' : '0',
    lite: i < 12 || (i >= 13 && i < 17) ? '1' : '0',
    api_usd: '0.004',
  }));
  const controlRows = Array.from({ length: 12 }, (_, i) => ({
    case: `C${i}`,
    group: 'control',
    ordinary: '1',
    lite: '1',
    api_usd: '0.004',
  }));
  const unpairedRows = Array.from({ length: 24 }, (_, i) => ({
    case: `U${i}`,
    group: 'unpaired',
    ordinary: '0',
    lite: '0',
    api_usd: '0.004',
  }));
  const autoRows = [
    ...hardRows.map((r, i) => ({
      ...r,
      auto: i < 16 || i === 17 ? '1' : '0',
      auto_usd: '0.007',
    })),
    ...controlRows.map((r) => ({ ...r, auto: '1', auto_usd: '0.007' })),
  ];
  const trial = reconcilePairedTrialOutcomes(
    [...hardRows, ...controlRows, ...unpairedRows],
    autoRows,
  );
  assert.equal(trial.liteCases, 106);
  assert.equal(trial.autoCases, 82);
  assert.deepEqual(trial.hardPanel, {
    total: 70,
    freePass: 13,
    litePass: 16,
    autoPass: 17,
    freePlusLitePass: 17,
    allThreePass: 18,
    liteAddedOverFree: 4,
    autoBeyondBoth: 1,
  });
  assert.equal(trial.costs.combinedUsd, '0.998');
  assert.equal(trial.costs.counterfactualLiteUsd, '0.228');
  assert.equal(trial.costs.counterfactualLitePerExtraUsd, '0.057');
  assert.equal(trial.costs.counterfactualAutoUsd, '0.371');
  assert.equal(trial.holderCredit, 0);

  const ledger = reconcileMillLedger([
    ...Array.from({ length: 614 }, () => ({ mode: 'lite', mill_usd: 4 })),
    ...Array.from({ length: 352 }, () => ({ mode: 'auto', mill_usd: 7 })),
  ]);
  assert.equal(ledger.totalCalls, 966);
  assert.equal(ledger.totalMills, 4920);
  assert.equal(ledger.totalUsd, '4.920');
  assert.equal(ledger.remainingMills, 3080);
  assert.equal(ledger.unmatchedReservations, 0);
  assert.equal(ledger.withinCeiling, true);

  // Validate request body for cycle & district URL check
  assert.deepEqual(buildExaSearchRequestBody({ ...city, cycle: '(2025 OR 2026)' }), {
    query: '"City of Example" Michigan elected officials roster (2025 OR 2026)',
    type: 'lite',
    includeDomains: ['.gov', '.us'],
    contents: { text: false, highlights: false },
    numResults: 10,
  });
  assert.equal(validateDiscoveredUrl('https://www.examplelibrary.org/board', 'gov_doc'), null);
  assert.equal(
    validateDiscoveredUrl('https://www.examplelibrary.org/board', 'district_site')
      ?.requiresAuthorityProof,
    true,
  );
});
