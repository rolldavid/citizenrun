import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { runSearch } from './office-source-search.mjs';

const city = { state: 'MI', government: 'City of Example', topic: 'roster' };
const town = { state: 'MA', government: 'Example County', topic: 'filing' };
const env = { EXA_API_KEY: 'fixture' };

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
  assert.deepEqual(await runSearch(args, env, request), { planned: 1, executed: 0 });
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

test('CLI reports counts only, stays silent in CI and refuses outputs inside version control', async (t) => {
  const { dir, output, args, live } = batch(t);
  const cli = join(import.meta.dirname, 'office-source-search.mjs');
  const dry = spawnSync(process.execPath, [cli, ...args], { env: {}, encoding: 'utf8' });
  assert.equal(dry.status, 0);
  assert.equal(dry.stderr, '');
  assert.deepEqual(JSON.parse(dry.stdout), { planned: 1, executed: 0 });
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
    [],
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
      query: '"City of Example" Michigan elected officials roster site:.gov',
      type: 'fast',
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
  assert.deepEqual(await runSearch(live, env, request), { planned: 1, executed: 1 });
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
