// Optional local leads after free browser checks. Manually verify each link before using it.
// node scripts/office-source-search.mjs --input reviewed.json --max-searches 2
// Approved paid search only: add --execute --output <new JSON file outside version control>.
import {
  closeSync,
  existsSync,
  lstatSync,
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

const TOPICS = new Map([
  ['roster', 'elected officials roster'],
  ['pay', 'elected official compensation schedule'],
  ['election', 'election dates and results'],
  ['filing', 'candidate filing requirements'],
  ['powers', 'charter duties and powers'],
  ['votes', 'meeting minutes recorded votes'],
  ['finance', 'campaign finance disclosures'],
]);
const GOVERNMENT =
  /^(?:city|town|county|township|borough|parish|village|state) of .+|.+ (?:county|township|borough|parish|city council|legislature|school district|water district|fire district|board of education)$/iu;
const CONTACT =
  /\b(?:(?:mail|e-mail|email|phone|contact|name|mobile|official|mayor|councilmember|senator|representative)s?|tel|fax|director(?:y|ies)|address(?:es)?|staff|mr|mrs|ms|dr)\b/iu;

function check(condition) {
  if (!condition) throw new Error('Invalid search scope or response');
}

function reviewed(input, limit) {
  check(input?.endsWith('.json'));
  const stat = lstatSync(input);
  check(stat.isFile() && stat.size <= 16384);
  const rows = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(readFileSync(input)));
  check(Array.isArray(rows) && rows.length > 0 && rows.length <= limit);
  const seen = new Set();
  for (const row of rows) {
    check(row && Object.keys(row).sort().join(',') === 'government,state,topic');
    const { state, government, topic } = row;
    check(typeof state === 'string' && typeof government === 'string' && TOPICS.has(topic));
    const stateName = stateByCode(state).name;
    check(
      government.length <= 80 &&
        /^[\p{L}][\p{L}’'-]*(?: [\p{L}][\p{L}’'-]*){1,9}$/u.test(government),
    );
    check(GOVERNMENT.test(government) && !CONTACT.test(government));
    if (/^state of /iu.test(government))
      check(government.toLowerCase() === 'state of ' + stateName.toLowerCase());
    const key = state + ' ' + government.toLowerCase() + ' ' + topic;
    check(!seen.has(key));
    seen.add(key);
  }
  return rows;
}

function reserve(output) {
  check(output?.endsWith('.json'));
  const dir = realpathSync(dirname(output));
  for (let folder = dir; ; folder = dirname(folder)) {
    check(!existsSync(join(folder, '.git')));
    if (folder === dirname(folder)) break;
  }
  return openSync(join(dir, basename(output)), 'wx', 0o600);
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
    body: JSON.stringify({
      query:
        '"' +
        row.government +
        '" ' +
        stateByCode(row.state).name +
        ' ' +
        TOPICS.get(row.topic) +
        ' site:.gov',
      type: 'fast',
      numResults: 5,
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
  const results = JSON.parse(text + decoder.decode())?.results;
  check(Array.isArray(results) && results.length <= 5);
  return [...new Set(results.map((result) => official(result?.url)).filter(Boolean))];
}

export async function runSearch(args, env, request) {
  check(!env.CI && !env.GITHUB_ACTIONS);
  const { values, tokens } = parseArgs({
    args,
    tokens: true,
    options: {
      input: { type: 'string' },
      output: { type: 'string' },
      'max-searches': { type: 'string' },
      execute: { type: 'boolean' },
    },
  });
  check(
    tokens.length === Object.keys(values).length && /^(?:[1-9]|10)$/u.test(values['max-searches']),
  );
  const rows = reviewed(values.input, Number(values['max-searches']));
  if (!values.execute) return { planned: rows.length, executed: 0 };
  const key = env.EXA_API_KEY;
  check(typeof key === 'string' && /^[!-~]{1,256}$/u.test(key));
  const fd = reserve(values.output);
  const leads = [];
  try {
    for (const row of rows) leads.push({ ...row, urls: await search(row, key, request) });
  } finally {
    // Keep completed searches if a later call fails. Never retry a billable request.
    try {
      writeFileSync(fd, JSON.stringify({ complete: leads.length === rows.length, leads }) + '\n');
    } finally {
      closeSync(fd);
    }
  }
  return { planned: rows.length, executed: leads.length };
}

if (import.meta.main) {
  try {
    const counts = await runSearch(process.argv.slice(2), process.env, globalThis.fetch);
    process.stdout.write(JSON.stringify(counts) + '\n');
  } catch {
    if (!process.env.CI && !process.env.GITHUB_ACTIONS)
      process.stderr.write(
        'Search stopped. Check reviewed input, limit, key and new private output path. No automatic retry.\n',
      );
    process.exitCode = 1;
  }
}
