// One-off lead discovery only after free checks. Review every input government and topic.
// node scripts/office-source-search.mjs --input reviewed.json --max-searches 2
// Optional --reviewed-prior leads.json: retain only personally verified links in this copy.
// For approved spending only, add --execute --output <new private JSON file>. All files
// must be outside version control. No request on a dry run or an empty plan.
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  openSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import process from 'node:process';
import { URL } from 'node:url';
import { parseArgs, TextDecoder } from 'node:util';
import { stateByCode } from '../pipeline/lib/states.ts';

// https://exa.ai/docs/admin/pricing (checked 2026-12-18). Lite includes 10 results.
// Use integer thousandths of a dollar. Do not assume any credits or discounts.
const MILLS_PER_REQUEST = 4;
const RESULTS = 5;
const usd = (requests) => ((requests * MILLS_PER_REQUEST) / 1000).toFixed(3);

const TOPICS = new Map([
  ['roster', 'elected officials roster'],
  ['pay', 'elected official compensation schedule'],
  ['election', 'election dates and results'],
  ['filing', 'candidate filing requirements'],
  ['powers', 'charter duties and powers'],
  ['votes', 'meeting minutes recorded votes'],
  ['finance', 'campaign finance disclosures'],
  ['api', 'open data API elected offices datasets documentation'],
  ['bulk', 'elections elected offices bulk data download CSV'],
  ['party-seats', 'precinct committee seats allocation table county election office'],
  ['party-terms', 'precinct committee election term dates appointments vacancies'],
  ['terms', 'elected offices district term start and end dates'],
]);
const GOVERNMENT =
  /^(?:city|town|county|township|borough|parish|village|state) of .+|.+ (?:county|township|borough|parish|city council|legislature|school district|water district|fire district|board of education)$/iu;
const CONTACT =
  /\b(?:(?:mail|e-mail|email|phone|contact|name|mobile|official|mayor|councilmember|senator|representative|incumbent|candidate|chair|chairperson|member|profile|employee|governor|commissioner|president|judge)s?|tel|fax|director(?:y|ies)|address(?:es)?|staff|mr|mrs|ms|dr)\b/iu;

function check(condition) {
  if (!condition) throw new Error('Invalid search scope or response');
}

function external(file) {
  check(file?.endsWith('.json'));
  const dir = realpathSync(dirname(file));
  for (let folder = dir; ; folder = dirname(folder)) {
    check(!existsSync(join(folder, '.git')));
    if (folder === dirname(folder)) break;
  }
  return join(dir, basename(file));
}

function read(file, maxBytes) {
  const fd = openSync(
    external(file),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = fstatSync(fd);
    check(stat.isFile() && stat.size <= maxBytes);
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(fd)));
  } finally {
    closeSync(fd);
  }
}

function scope(row, prior) {
  check(
    row &&
      Object.keys(row).sort().join(',') ===
        (prior ? 'government,state,topic,urls' : 'government,state,topic'),
  );
  const { state, government, topic } = row;
  check(typeof state === 'string' && typeof government === 'string' && TOPICS.has(topic));
  const stateName = stateByCode(state).name;
  check(
    government.length <= 80 && /^[\p{L}][\p{L}’'-]*(?: [\p{L}][\p{L}’'-]*){1,9}$/u.test(government),
  );
  check(GOVERNMENT.test(government) && !CONTACT.test(government));
  if (/^state of /iu.test(government))
    check(government.toLowerCase() === 'state of ' + stateName.toLowerCase());
  return state + ' ' + government.normalize('NFC').toLowerCase() + ' ' + topic;
}

// Only a reviewed success suppresses a lookup. A partially completed receipt can
// contain valid earlier searches. An empty result establishes no coverage.
function priorKeys(file) {
  const done = new Set();
  if (file === undefined) return done;
  const receipt = read(file, 131072);
  check(receipt && Object.keys(receipt).sort().join(',') === 'complete,leads');
  check(
    typeof receipt.complete === 'boolean' &&
      Array.isArray(receipt.leads) &&
      receipt.leads.length <= 10,
  );
  for (const lead of receipt.leads) {
    const key = scope(lead, true);
    check(Array.isArray(lead.urls) && lead.urls.length <= RESULTS);
    check(lead.urls.every((url) => official(url) !== null));
    if (lead.urls.length) done.add(key);
  }
  return done;
}

function reviewed(input, prior, limit) {
  const rows = read(input, 16384);
  check(Array.isArray(rows) && rows.length <= 10);
  const done = priorKeys(prior);
  const seen = new Set();
  const pending = rows.filter((row) => {
    const key = scope(row, false);
    check(!seen.has(key));
    seen.add(key);
    return !done.has(key);
  });
  check(pending.length <= limit);
  return { pending, skipped: rows.length - pending.length };
}

// Keep only plain HTTPS links under the US government namespace. No searches for contacts,
// redirects, query parameters, embedded credentials or downloads of result pages.
function official(url) {
  check(typeof url === 'string' && url.length <= 2048);
  if (
    !/^https:\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+gov(?:\/[a-z0-9._~/-]*)?$/iu.test(url)
  )
    return null;
  const parsed = new URL(url);
  return parsed.hostname.endsWith('.gov') && !parsed.pathname.includes('//') ? parsed.href : null;
}

async function search(row, key, request) {
  const response = await request('https://api.exa.ai/search', {
    method: 'POST',
    redirect: 'error',
    signal: globalThis.AbortSignal.timeout(15000),
    headers: { 'x-api-key': key, 'content-type': 'application/json' },
    // https://exa.ai/docs/reference/search. Never relax the filter or retry a refusal.
    body: JSON.stringify({
      query:
        '"' + row.government + '" ' + stateByCode(row.state).name + ' ' + TOPICS.get(row.topic),
      type: 'lite',
      includeDomains: ['*.gov'],
      contents: { text: false, highlights: false },
      numResults: RESULTS,
    }),
  });
  check(
    response.status === 200 &&
      !response.redirected &&
      response.headers.get('content-type')?.split(';')[0] === 'application/json',
  );
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let text = '';
  for await (const chunk of response.body) {
    bytes += chunk.byteLength;
    check(bytes <= 131072);
    text += decoder.decode(chunk, { stream: true });
  }
  const payload = JSON.parse(text + decoder.decode());
  const results = payload?.results;
  check(Array.isArray(results) && results.length <= RESULTS);
  // A provider-reported price increase stops further calls in this batch.
  if (payload.costDollars !== undefined) {
    const cost = payload.costDollars?.total;
    check(Number.isFinite(cost) && cost >= 0 && cost <= MILLS_PER_REQUEST / 1000);
  }
  return [
    ...new Set(
      results.map((result) => official(result?.url)).filter((url) => url && !url.includes(key)),
    ),
  ];
}

export async function runSearch(args, env, request) {
  check(!env.CI && !env.GITHUB_ACTIONS);
  const { values, tokens } = parseArgs({
    args,
    tokens: true,
    options: {
      input: { type: 'string' },
      output: { type: 'string' },
      'reviewed-prior': { type: 'string' },
      'max-searches': { type: 'string' },
      execute: { type: 'boolean' },
    },
  });
  check(
    tokens.length === Object.keys(values).length && /^(?:[0-9]|10)$/u.test(values['max-searches']),
  );
  const limit = Number(values['max-searches']);
  const { pending, skipped } = reviewed(values.input, values['reviewed-prior'], limit);
  const summary = {
    planned: pending.length,
    skipped,
    executed: 0,
    maxSearches: limit,
    litePerRequestUsd: usd(1),
    budgetUsd: usd(limit),
    estimatedMaxUsd: usd(pending.length),
  };
  if (!values.execute || !pending.length) return summary;
  const key = env.EXA_API_KEY;
  check(typeof key === 'string' && /^[!-~]{1,256}$/u.test(key));
  const fd = openSync(external(values.output), 'wx', 0o600);
  const leads = [];
  try {
    for (const row of pending) {
      // Count the attempt before sending. A failed call may still be billable.
      check(summary.executed < limit);
      summary.executed++;
      leads.push({ ...row, urls: await search(row, key, request) });
    }
  } catch {
    // Transport and JSON errors can include request headers or response fragments.
    throw new Error('Search stopped after a potentially billable attempt. No automatic retry.');
  } finally {
    // Keep completed searches if a later call fails. Never retry a billable request.
    try {
      writeFileSync(
        fd,
        JSON.stringify({ complete: leads.length === pending.length, leads }) + '\n',
      );
    } finally {
      closeSync(fd);
    }
  }
  return summary;
}

if (import.meta.main) {
  try {
    const counts = await runSearch(process.argv.slice(2), process.env, globalThis.fetch);
    process.stdout.write(JSON.stringify(counts) + '\n');
  } catch {
    if (!process.env.CI && !process.env.GITHUB_ACTIONS)
      process.stderr.write(
        'Search stopped. Check reviewed files, limit, key and new private output path. A failed call may be billable. No automatic retry.\n',
      );
    process.exitCode = 1;
  }
}
