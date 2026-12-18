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
import { runSearch } from './office-source-search.mjs';

const city = { state: 'MI', government: 'City of Example', topic: 'roster' };
const town = { state: 'MA', government: 'Example County', topic: 'filing' };
const env = { EXA_API_KEY: 'fixture' };
const one = {
  planned: 1,
  skipped: 0,
  executed: 0,
  maxSearches: 2,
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

test('dry-run is local even with a key, and CI or a missing key cannot execute', async (t) => {
  const { output, args, live } = batch(t);
  let calls = 0;
  const request = () => {
    calls++;
  };
  assert.deepEqual(await runSearch(args, env, request), one);
  for (const vars of [
    {},
    { ...env, CI: 'true' },
    { ...env, GITHUB_ACTIONS: 'true' },
    { EXA_API_KEY: ' ' },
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
  assert.deepEqual(JSON.parse(dry.stdout), one);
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
  writeFileSync(input, ' '.repeat(16385));
  await blocked(live);
  assert.equal(calls, 0);
  assert.equal(existsSync(output), false);
});

test('makes exactly one bounded metadata query and writes only approved links to an exclusive private file', async (t) => {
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
      includeDomains: ['*.gov'],
      contents: { text: false, highlights: false },
      numResults: 5,
    });
    return globalThis.Response.json({
      results: [
        { url: 'https://example.gov/council', title: 'discarded', text: 'discarded' },
        { url: 'https://example.gov/council' },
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
      { ...city, urls: ['https://example.gov/council', 'https://dept.example.gov/meetings.pdf'] },
    ],
  });
});

test('refuses malformed, oversized, redirected or failed responses and never retries', async (t) => {
  for (const response of [
    globalThis.Response.redirect('https://example.test/redirect'),
    new globalThis.Response(null, { status: 429 }),
    globalThis.Response.json({ results: [{ url: 12 }] }),
    globalThis.Response.json({ results: Array(6).fill({ url: 'https://example.gov/' }) }),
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

test('keeps completed searches on a transport failure with no unsafe or parameterized URLs', async (t) => {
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
    budgetUsd: '0.016',
    estimatedMaxUsd: '0.016',
  };
  assert.deepEqual(await runSearch(flags, {}, request), budget);
  assert.equal(calls, 0);
  assert.deepEqual(await runSearch([...flags, '--execute'], env, request), {
    ...budget,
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
    assert.equal(body.numResults, 5);
    assert.deepEqual(body.includeDomains, ['*.gov']);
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
    { complete: true, leads: [{ ...lead, urls: Array(6).fill('https://example.gov/') }] },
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
