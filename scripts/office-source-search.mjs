// One-off lead discovery only after free checks. Review every input government and topic.
// node scripts/office-source-search.mjs --input reviewed.json --max-searches 2
// Optional --reviewed-prior leads.json: retain only personally verified links in this copy.
// Shared pause is ON by default (zero standing approval to spend). For approved spending only,
// set EXA_PAID_APPROVED=true and pass --execute --output <new private JSON file>. All files
// must be outside version control. Recurring paid jobs / CI / cron are permanently disabled.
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

// https://exa.ai/docs/admin/pricing (checked 2026-12-30). Lite includes 10 results at 4 mills.
// Use integer thousandths of a dollar (mills). Do not assume any credits or discounts.
export const MILLS_PER_REQUEST = 4;
export const MILLS_PER_LITE_REQUEST = 4;
export const MILLS_PER_AUTO_REQUEST = 7;
export const RESULTS = 10;
export const PAID_SEARCH_PAUSED_DEFAULT = true;
const MAX_BATCH_SIZE = 10;

const usd = (mills) => (mills / 1000).toFixed(3);

export const TOPICS = new Map([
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
  ['library', 'public library board of trustees elected officials'],
  ['cancellations', 'consolidated election cancellation declarations'],
  ['township-officers', 'county township officers list'],
]);

/** Forbidden aggregators, private DBs, and reviewed noise domains excluded from discovery. */
export const EXCLUDED_DISCOVERY_DOMAINS = Object.freeze([
  'livedemocracy.us',
  'citydirectory.us',
  'countyportal.us',
  'exa.ai',
  'ballotpedia.org',
  'ballotpedia.s3.amazonaws.com',
  'ballotready.org',
  'boarddocs.com',
  'cicerodata.com',
  'legiscan.com',
  'littlesis.org',
  'opendatamaps.com',
  'wikipedia.org',
  'wikimedia.org',
  'facebook.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'tiktok.com',
  'reddit.com',
  'yelp.com',
  'ncsl.org',
  'csg.org',
  'publiclaws.org',
  'usgovexplained.org',
  'edgepedia.org',
  'board-of-elections.org',
]);

const DISTRICT_SITE_TLD_RE = /\.(?:gov|us|org|com|info|edu|net)$/iu;
const GOV_DOC_TLD_RE = /\.(?:gov|us)$/iu;
const FORBIDDEN_QUERY_PARAM_RE =
  /(?:^|&)(?:api[_-]?key|key|secret|token|password|passwd|auth|session)=/iu;
const DISTRICT_ENTITY_RE =
  /\b(?:library|public library|library district|school district|unified school|board of education|water district|fire district|fire protection|park district|port district|utility district|sanitation district|sewer district|hospital district|transit district|conservation district|cemetery district|town manager|community district)\b/iu;

const GOVERNMENT =
  /^(?:(?:city|town|county|township|borough|parish|village|state) of .+|.+ (?:county|township|borough|parish|city council|legislature|school district|public library|library district|library|water district|fire district|fire protection district|park district|port district|utility district|sanitation district|sewer district|hospital district|transit district|conservation district|cemetery district|special district|board of education|town manager))$/iu;

const CONTACT =
  /\b(?:(?:mail|e-mail|email|phone|contact|name|mobile|official|mayor|councilmember|senator|representative|incumbent|candidate|chair|chairperson|member|profile|employee|governor|commissioner|president|judge)s?|tel|fax|director(?:y|ies)|address(?:es)?|staff|mr|mrs|ms|dr)\b/iu;

const ALLOWED_ROW_KEYS = new Set(['state', 'government', 'topic', 'family', 'cycle', 'mode']);
const ALLOWED_PRIOR_KEYS = new Set([
  'state',
  'government',
  'topic',
  'family',
  'cycle',
  'mode',
  'urls',
]);
const ALLOWED_MODES = new Set(['gov_doc', 'district_site']);
const CYCLE_RE = /^(?:20[2-3]\d(?:-(?:20[2-3]\d))?|\(20[2-3]\d OR 20[2-3]\d\))$/u;
const FAMILY_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/u;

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

/** True when paid Exa execution is paused or disallowed in the current environment. */
export function isPaidSearchPaused(env = {}) {
  if (env.CI || env.GITHUB_ACTIONS || env.CRON || env.SCHEDULED_JOB) return true;
  if (env.EXA_PAID_PAUSED === 'true' || env.EXA_PAID_PAUSED === '1') return true;
  return env.EXA_PAID_APPROVED !== 'true';
}

/** Recurring paid discovery jobs remain permanently disabled. */
export function isRecurringPaidJobDisabled() {
  return true;
}

/** Normalizes a host to lowercase bare domain (stripping leading `www.` and trailing dot). */
export function normalizeBareHost(hostOrUrl) {
  let host = String(hostOrUrl ?? '')
    .trim()
    .toLowerCase();
  if (host.includes('://')) {
    try {
      host = new URL(host).hostname.toLowerCase();
    } catch {
      return '';
    }
  }
  host = host.replace(/\.+$/u, '');
  return host.startsWith('www.') ? host.slice(4) : host;
}

/** True when hostname belongs to an excluded aggregator, private DB, or social host. */
export function isExcludedDiscoveryHost(host) {
  const lower = String(host ?? '')
    .trim()
    .toLowerCase()
    .replace(/\.+$/u, '');
  if (!lower || !lower.includes('.')) return true;
  if (/^ballotpedia(?:[.-].*)?\.amazonaws\.com$/iu.test(lower)) return true;
  return EXCLUDED_DISCOVERY_DOMAINS.some((bad) => lower === bad || lower.endsWith('.' + bad));
}

/** Infers search mode (`gov_doc` vs `district_site`) from explicit mode or entity/topic shape. */
export function resolveSearchMode(row) {
  if (row?.mode !== undefined) {
    check(typeof row.mode === 'string' && ALLOWED_MODES.has(row.mode));
    return row.mode;
  }
  if (row?.topic === 'library' || DISTRICT_ENTITY_RE.test(row?.government ?? '')) {
    return 'district_site';
  }
  return 'gov_doc';
}

/** Builds a canonical deduplication key across `(state, authority, family, cycle)`. */
export function discoveryDedupKey(row) {
  const state = String(row.state ?? '')
    .trim()
    .toUpperCase();
  const authority = String(row.government ?? '')
    .normalize('NFC')
    .trim()
    .replace(/\s+/gu, ' ')
    .toLowerCase();
  const family = String(row.family ?? row.topic ?? '')
    .trim()
    .toLowerCase();
  const cycle = String(row.cycle ?? 'current')
    .trim()
    .toLowerCase();
  return `${state}|${authority}|${family}|${cycle}`;
}

function scope(row, prior) {
  check(row && typeof row === 'object' && !Array.isArray(row));
  const allowed = prior ? ALLOWED_PRIOR_KEYS : ALLOWED_ROW_KEYS;
  const keys = Object.keys(row);
  check(keys.every((k) => allowed.has(k)));
  check('state' in row && 'government' in row && 'topic' in row);
  if (prior) check('urls' in row);

  const { state, government, topic, family, cycle, mode } = row;
  check(typeof state === 'string' && typeof government === 'string' && TOPICS.has(topic));
  if (family !== undefined) check(typeof family === 'string' && FAMILY_RE.test(family));
  if (cycle !== undefined) check(typeof cycle === 'string' && CYCLE_RE.test(cycle));
  if (mode !== undefined) check(typeof mode === 'string' && ALLOWED_MODES.has(mode));

  const stateName = stateByCode(state).name;
  check(
    government.length <= 80 && /^[\p{L}][\p{L}’'-]*(?: [\p{L}][\p{L}’'-]*){1,9}$/u.test(government),
  );
  check(GOVERNMENT.test(government) && !CONTACT.test(government));
  if (/^state of /iu.test(government)) {
    check(government.toLowerCase() === 'state of ' + stateName.toLowerCase());
  }
  return discoveryDedupKey(row);
}

/**
 * Validates a returned discovery URL under the active search mode (`gov_doc` or `district_site`).
 * - Enforces plain HTTPS, no credentials, no fragments, no double-slash paths, no excluded/private hosts,
 *   and no secret-like query parameters.
 * - `gov_doc`: allows `.gov` and `.us` hosts only.
 * - `district_site`: allows `.gov`, `.us`, `.org`, `.com`, `.info`, `.edu`, `.net` (preserving public
 *   library, school, water, fire, town, and manager sites), flagging non-`.gov`/`.us` origins with
 *   `requiresAuthorityProof: true`.
 */
export function validateDiscoveredUrl(url, mode = 'gov_doc') {
  check(typeof url === 'string' && url.length <= 2048);
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (
    parsed.protocol !== 'https:' ||
    parsed.port !== '' ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    parsed.hash !== ''
  ) {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,12}$/u.test(host)) return null;
  if (isExcludedDiscoveryHost(host)) return null;
  if (parsed.pathname.includes('//')) return null;
  if (!/^[a-z0-9._~/%-]*$/iu.test(parsed.pathname)) return null;

  const query = parsed.search.slice(1);
  if (query !== '') {
    if (FORBIDDEN_QUERY_PARAM_RE.test(query)) return null;
    if (!/^[a-z0-9._~=&%-]{1,256}$/iu.test(query)) return null;
    // Strict gov_doc mode keeps queryless URLs unless explicitly an approved public document path
    if (mode === 'gov_doc' && !/\.(?:pdf|aspx?|php|cfm)$/iu.test(parsed.pathname)) return null;
  }

  const isGovNamespace = GOV_DOC_TLD_RE.test(host);
  if (mode === 'gov_doc' && !isGovNamespace) return null;
  if (mode === 'district_site' && !DISTRICT_SITE_TLD_RE.test(host)) return null;

  return {
    url: parsed.href,
    host,
    bareHost: normalizeBareHost(host),
    origin: `${parsed.origin}/`,
    isGovNamespace,
    requiresAuthorityProof: !isGovNamespace,
  };
}

function official(url, mode = 'gov_doc') {
  return validateDiscoveredUrl(url, mode)?.url ?? null;
}

// Only a reviewed success suppresses a lookup. A partially completed receipt can
// contain valid earlier searches. An empty result establishes no coverage.
function priorKeys(file) {
  const done = new Set();
  if (file === undefined) return done;
  const receipt = read(file, 262144);
  check(receipt && Object.keys(receipt).sort().join(',') === 'complete,leads');
  check(
    typeof receipt.complete === 'boolean' &&
      Array.isArray(receipt.leads) &&
      receipt.leads.length <= MAX_BATCH_SIZE,
  );
  for (const lead of receipt.leads) {
    const key = scope(lead, true);
    const mode = resolveSearchMode(lead);
    check(Array.isArray(lead.urls) && lead.urls.length <= RESULTS);
    check(lead.urls.every((url) => official(url, mode) !== null));
    if (lead.urls.length) done.add(key);
  }
  return done;
}

function reviewed(input, prior, limit) {
  const rows = read(input, 32768);
  check(Array.isArray(rows) && rows.length <= MAX_BATCH_SIZE);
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

/**
 * Builds the tested Exa Lite request payload without contents/summaries/AI answers or
 * publication-date filters.
 */
export function buildExaSearchRequestBody(row) {
  const mode = resolveSearchMode(row);
  const stateName = stateByCode(row.state).name;
  const cycleText = row.cycle ? ` ${row.cycle}` : '';
  const query = `"${row.government}" ${stateName} ${TOPICS.get(row.topic)}${cycleText}`;
  if (mode === 'gov_doc') {
    return {
      query,
      type: 'lite',
      includeDomains: ['.gov', '.us'],
      contents: { text: false, highlights: false },
      numResults: RESULTS,
    };
  }
  return {
    query,
    type: 'lite',
    excludeDomains: [...EXCLUDED_DISCOVERY_DOMAINS],
    contents: { text: false, highlights: false },
    numResults: RESULTS,
  };
}

/**
 * Free-first decision tree (CR-23 / DN-57):
 * Checks eligibility, due status, reader repair status, free-route exhaustion (canonical URL,
 * bare host, parent links, sibling docs, vendor routes, ordinary search, filings/results/minutes),
 * direct watch coverage, and the shared paid pause before admitting a paid exception.
 */
export function evaluateFreeFirstGate(candidate, opts = {}) {
  const key = discoveryDedupKey(candidate);
  const watchKeys = opts.directWatchKeys ?? new Set();
  const paused = opts.paidPaused ?? PAID_SEARCH_PAUSED_DEFAULT;

  if (candidate.landownerOnly === true || candidate.eligibleElectorate === false) {
    return {
      key,
      eligibleForPaidQueue: false,
      action: 'hold_ineligible',
      reason: 'landowner_only_or_ineligible_electorate',
    };
  }
  if (watchKeys.has(key)) {
    return {
      key,
      eligibleForPaidQueue: false,
      action: 'already_covered',
      reason: 'verified_origin_in_direct_weekly_watch',
    };
  }
  if (candidate.readerFailed === true) {
    return {
      key,
      eligibleForPaidQueue: false,
      action: 'repair_reader',
      reason: 'failed_reader_is_repair_job_not_paid_search',
    };
  }
  if (candidate.factDue === false) {
    return {
      key,
      eligibleForPaidQueue: false,
      action: 'not_due',
      reason: 'changed_fact_not_due',
    };
  }
  const freeChecks = candidate.freePathsChecked ?? {};
  const requiredFreeChecks = [
    'canonicalUrl',
    'bareHost',
    'parentLinks',
    'ordinarySearch',
    'publicRecords',
  ];
  const missingFree = requiredFreeChecks.filter((name) => freeChecks[name] !== true);
  if (missingFree.length > 0 || candidate.freeRereadSinceChange === false) {
    return {
      key,
      eligibleForPaidQueue: false,
      action: 'reread_free',
      reason:
        missingFree.length > 0
          ? `free_paths_unchecked:${missingFree.join(',')}`
          : 'reread_free_since_change',
    };
  }
  if (paused) {
    return {
      key,
      eligibleForPaidQueue: false,
      action: 'paused',
      reason: 'shared_paid_pause_active',
    };
  }
  return {
    key,
    eligibleForPaidQueue: true,
    action: 'queue_paid_lite_exception',
    reason: 'free_paths_exhausted_and_due',
  };
}

/**
 * Deduplicates candidate searches across `(state, authority, family, cycle)` and filters out
 * any keys already covered by the direct weekly watch or reviewed prior receipts.
 */
export function deduplicateSearchQueue(candidates, existingWatchKeys = new Set()) {
  const seen = new Set();
  const kept = [];
  const duplicates = [];
  const watchCovered = [];

  for (const row of candidates) {
    const key = discoveryDedupKey(row);
    if (existingWatchKeys.has(key)) {
      watchCovered.push({ key, row });
      continue;
    }
    if (seen.has(key)) {
      duplicates.push({ key, row });
      continue;
    }
    seen.add(key);
    kept.push({ key, row });
  }
  return { kept, duplicates, watchCovered };
}

/**
 * Saves a verified discovery origin into the direct free weekly watch so the same authority,
 * document family, and cycle are never searched again with paid queries.
 * Off-domain (non-`.gov`/`.us`) origins require explicit `authorityProof`.
 */
export function promoteVerifiedOriginToWeeklyWatch(existingWatch, candidate) {
  const mode = resolveSearchMode(candidate);
  const validated = validateDiscoveredUrl(candidate.url, mode);
  if (validated === null) {
    return { accepted: false, reason: 'invalid_or_forbidden_url', watch: [...existingWatch] };
  }
  if (validated.requiresAuthorityProof && !candidate.authorityProof) {
    return {
      accepted: false,
      reason: 'off_domain_requires_authority_proof',
      watch: [...existingWatch],
    };
  }
  const key = discoveryDedupKey(candidate);
  const nextEntry = {
    key,
    state: candidate.state.toUpperCase(),
    authority: candidate.government,
    family: candidate.family ?? candidate.topic,
    cycle: candidate.cycle ?? 'current',
    origin: validated.origin,
    bareHost: validated.bareHost,
    verifiedUrl: validated.url,
    authorityProof: candidate.authorityProof ?? 'gov_namespace',
    watchCadence: 'weekly_direct',
    recurringPaidEnabled: false,
    verifiedOn: candidate.verifiedOn ?? null,
  };
  const already = existingWatch.some(
    (item) => item.key === key && item.bareHost === validated.bareHost,
  );
  if (already) {
    return { accepted: true, deduplicated: true, entry: nextEntry, watch: [...existingWatch] };
  }
  return {
    accepted: true,
    deduplicated: false,
    entry: nextEntry,
    watch: [...existingWatch, nextEntry],
  };
}

/**
 * Reconciles paired free vs Lite vs Auto trial outcomes (e.g. 106 Lite cases and 82 Auto
 * controls + hard questions). Enforces zero holder credit (`holderCredit: 0`).
 */
export function reconcilePairedTrialOutcomes(liteRows, autoRows = []) {
  const byGroup = { paired: 0, control: 0, unpaired: 0 };
  let hardFreePass = 0;
  let hardLitePass = 0;
  let hardFreeOrLitePass = 0;
  let hardLiteAddedOverFree = 0;
  let hardFreeMisses = 0;
  let totalLiteMills = 0;

  const liteByCase = new Map();
  for (const row of liteRows) {
    const group = row.group ?? 'paired';
    if (group in byGroup) byGroup[group] += 1;
    const free = Number(row.ordinary) === 1;
    const lite = Number(row.lite) === 1;
    const mills = Math.round(Number(row.api_usd ?? 0.004) * 1000);
    totalLiteMills += mills;
    liteByCase.set(row.case, { group, free, lite });
    if (group === 'paired') {
      if (free) hardFreePass += 1;
      else hardFreeMisses += 1;
      if (lite) hardLitePass += 1;
      if (free || lite) hardFreeOrLitePass += 1;
      if (!free && lite) hardLiteAddedOverFree += 1;
    }
  }

  let autoTotal = 0;
  let autoHardPass = 0;
  let autoAllThreePass = 0;
  let autoBeyondBoth = 0;
  let totalAutoMills = 0;

  for (const row of autoRows) {
    autoTotal += 1;
    const mills = Math.round(Number(row.auto_usd ?? 0.007) * 1000);
    totalAutoMills += mills;
    const prior = liteByCase.get(row.case);
    const group = row.group ?? prior?.group ?? 'paired';
    const free = Number(row.ordinary) === 1;
    const lite = Number(row.lite) === 1;
    const auto = Number(row.auto) === 1;
    if (group === 'paired') {
      if (auto) autoHardPass += 1;
      if (free || lite || auto) autoAllThreePass += 1;
      if (!free && !lite && auto) autoBeyondBoth += 1;
    }
  }

  const counterfactualLiteMillsOnFreeMisses = hardFreeMisses * MILLS_PER_LITE_REQUEST;
  const remainingAfterFreeAndLite = hardFreeMisses - hardLiteAddedOverFree;
  const counterfactualAutoMillsOnRemaining = remainingAfterFreeAndLite * MILLS_PER_AUTO_REQUEST;

  return {
    liteCases: liteRows.length,
    autoCases: autoTotal,
    groups: byGroup,
    hardPanel: {
      total: byGroup.paired,
      freePass: hardFreePass,
      litePass: hardLitePass,
      autoPass: autoHardPass,
      freePlusLitePass: hardFreeOrLitePass,
      allThreePass: autoRows.length > 0 ? autoAllThreePass : hardFreeOrLitePass,
      liteAddedOverFree: hardLiteAddedOverFree,
      autoBeyondBoth,
    },
    costs: {
      totalLiteMills,
      totalAutoMills,
      combinedUsd: usd(totalLiteMills + totalAutoMills),
      counterfactualLiteUsd: usd(counterfactualLiteMillsOnFreeMisses),
      counterfactualLitePerExtraUsd:
        hardLiteAddedOverFree > 0
          ? usd(Math.round(counterfactualLiteMillsOnFreeMisses / hardLiteAddedOverFree))
          : null,
      counterfactualAutoUsd: usd(counterfactualAutoMillsOnRemaining),
    },
    // Discovery never grants incumbent / current holder credit.
    holderCredit: 0,
  };
}

/**
 * Reconciles an integer-mill spending ledger against a hard ceiling (default $8.000 = 8,000 mills).
 */
export function reconcileMillLedger(charges, ceilingMills = 8000) {
  let liteCalls = 0;
  let autoCalls = 0;
  let totalMills = 0;
  let unmatchedReservations = 0;
  let priceMismatchCount = 0;

  for (const c of charges) {
    if (c.reservedOnly === true || c.mill_usd === undefined || c.mill_usd === '') {
      unmatchedReservations += 1;
      continue;
    }
    const mills = Number(c.mill_usd);
    if (!Number.isInteger(mills) || mills < 0) {
      priceMismatchCount += 1;
      continue;
    }
    if (c.mode === 'lite') {
      liteCalls += 1;
      if (mills !== MILLS_PER_LITE_REQUEST) priceMismatchCount += 1;
    } else if (c.mode === 'auto') {
      autoCalls += 1;
      if (mills !== MILLS_PER_AUTO_REQUEST) priceMismatchCount += 1;
    }
    totalMills += mills;
  }

  return {
    totalCalls: liteCalls + autoCalls,
    liteCalls,
    autoCalls,
    totalMills,
    totalUsd: usd(totalMills),
    ceilingMills,
    remainingMills: Math.max(0, ceilingMills - totalMills),
    withinCeiling: totalMills <= ceilingMills,
    unmatchedReservations,
    priceMismatchCount,
  };
}

async function search(row, key, request) {
  const mode = resolveSearchMode(row);
  const body = buildExaSearchRequestBody(row);
  const response = await request('https://api.exa.ai/search', {
    method: 'POST',
    redirect: 'error',
    signal: globalThis.AbortSignal.timeout(15000),
    headers: { 'x-api-key': key, 'content-type': 'application/json' },
    // https://exa.ai/docs/reference/search. Never relax the filter, retry a refusal, or upgrade to Auto.
    body: JSON.stringify(body),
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
      results
        .map((result) => official(result?.url, mode))
        .filter((url) => url && !url.includes(key)),
    ),
  ];
}

export async function runSearch(args, env, request) {
  check(!env.CI && !env.GITHUB_ACTIONS && !env.CRON && !env.SCHEDULED_JOB);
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
  const paused = isPaidSearchPaused(env);
  const summary = {
    planned: pending.length,
    skipped,
    executed: 0,
    maxSearches: limit,
    resultsPerRequest: RESULTS,
    paidPaused: paused,
    recurringPaidDisabled: isRecurringPaidJobDisabled(),
    litePerRequestUsd: usd(MILLS_PER_REQUEST),
    budgetUsd: usd(limit * MILLS_PER_REQUEST),
    estimatedMaxUsd: usd(pending.length * MILLS_PER_REQUEST),
  };
  if (!values.execute || !pending.length) return summary;
  // Shared pause guard: zero standing approval to spend.
  check(!paused);
  const key = env.EXA_API_KEY;
  check(typeof key === 'string' && /^[!-~]{1,256}$/u.test(key));
  const fd = openSync(external(values.output), 'wx', 0o600);
  const leads = [];
  try {
    for (const row of pending) {
      // Reserve before sending. A failed call may still be billable.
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
    if (!process.env.CI && !process.env.GITHUB_ACTIONS) {
      process.stderr.write(
        'Search stopped. Check reviewed files, pause status, limit, key and new private output path. A failed call may be billable. No automatic retry.\n',
      );
    }
    process.exitCode = 1;
  }
}
