// The draft mode of the state funding run: a proposed donor table and the state's link proposals,
// written for review to a local folder that git ignores. The draft needs no reviewed table,
// writes nothing to the bucket's stage outputs, reports, bundles or datasets and nothing under
// data/: approved entries are written there by hand (D-580 item 2), and a proposal is evidence,
// never a link (D-583 item 2).
// Logs carry counts and state codes only.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { kebab } from '@citizenrun/shared';
import { stringify } from 'yaml';
import { loadFundingFiles } from '../../lib/data-files.ts';
import { loadCategoryFiles } from '../../lib/data-files-categories.ts';
import { repoRoot as defaultRepoRoot } from '../../lib/paths.ts';
import type { RunContext } from '../../lib/runner.ts';
import { parseYaml } from '../../lib/yaml.ts';
import { openLookupClassifier } from '../categories/state.ts';
import type { OrganisationProposal } from '../categories/state.ts';
import { STATE_ADAPTERS, stateAdapterFor } from './adapters.ts';
import { loadNicknamePairs, loadScopePersons } from './inputs.ts';
import type { StatePerson } from './inputs.ts';
import { ambiguousJurisdictionFilers, proposeLinks, usedLinks } from './join.ts';
import type { LinkProposal, UsedLink } from './join.ts';
import { classify } from './rows.ts';
import type { ClassifiedRow } from './rows.ts';
import type { MoneyStateDeps } from './run.ts';
import {
  ProfileInvalidError,
  assertStatewideProfile,
  raceCycle,
  seatGroupOf,
  windowsFor,
} from './scope.ts';
import type {
  StateAdapterProfile,
  StateContributionRow,
  StateFiler,
  StateSpendingRow,
  StateWindow,
} from './types.ts';

// ---------------------------------------------------------------------------------------------
// The draft key

/** Words a draft key never keeps: legal forms, PAC words and joining words. */
const DROPPED_WORDS: ReadonlySet<string> = new Set([
  'INC',
  'INCORPORATED',
  'LLC',
  'LLP',
  'LP',
  'LTD',
  'CO',
  'CORP',
  'CORPORATION',
  'COMPANY',
  'PAC',
  'POLITICAL',
  'ACTION',
  'COMMITTEE',
  'CMTE',
  'FUND',
  'OF',
  'THE',
  'AND',
  'FOR',
  'STATE',
]);

/** The spellings of "association" a draft key reads as one word. */
const ASSOCIATION_WORDS: ReadonlySet<string> = new Set(['ASSOCIATION', 'ASSOC', 'ASSN']);
const ASSOCIATION = 'ASSN';

/** NFKD without combining marks, upper case, `&` and every character outside A-Z, 0-9 as a space. */
function draftWords(text: string): string[] {
  return text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .replace(/&/g, ' ')
    .replace(/[^A-Z0-9 ]/g, ' ')
    .split(' ')
    .filter((word) => word !== '');
}

/**
 * The key that merges a donor's filed spellings for review: the words of the spelling with the
 * association words read as one, without legal forms, PAC and joining words, the state code or
 * the state's name. A name of several words in `stateNameTokens` is dropped where its words stand
 * together. A spelling left with no word keys by its cleaned words. Never written to data/.
 */
export function draftEntityKey(
  spelling: string,
  stateCode: string,
  stateNameTokens: readonly string[],
): string {
  const words = draftWords(spelling).map((word) =>
    ASSOCIATION_WORDS.has(word) ? ASSOCIATION : word,
  );
  const names = stateNameTokens.map(draftWords).filter((name) => name.length > 0);
  const single = new Set([
    ...DROPPED_WORDS,
    ...draftWords(stateCode),
    ...names.filter((name) => name.length === 1).map((name) => name[0] ?? ''),
  ]);
  const phrases = names.filter((name) => name.length > 1);
  const kept: string[] = [];
  let index = 0;
  while (index < words.length) {
    const phrase = phrases.find((name) => name.every((word, i) => words[index + i] === word));
    if (phrase !== undefined) {
      index += phrase.length;
      continue;
    }
    const word = words[index] ?? '';
    if (!single.has(word)) {
      kept.push(word);
    }
    index += 1;
  }
  return kept.length > 0 ? kept.join(' ') : words.join(' ');
}

// ---------------------------------------------------------------------------------------------
// The draft donor table

export type DraftDonor = {
  readonly key: string;
  readonly name: string;
  readonly spellings: readonly { spelling: string; cents: number; rows: number }[];
  readonly cents: number;
  readonly rows: number;
  readonly filers: number;
  readonly recipients: readonly { filerId: string; cents: number; rows: number }[];
  /** The classifier's proposed category for the reviewer (D-946); null when it gives none. */
  readonly category: string | null;
  /** The words of a filed spelling that show the proposed category; null with no category. */
  readonly categoryQuote: string | null;
};

/** The classifier's proposal for one filed spelling, or null. */
export type ProposalOf = (spelling: string) => OrganisationProposal | null;

const NO_PROPOSAL: ProposalOf = () => null;

export type DraftSponsor = {
  key: string;
  name: string;
  spellings: string[];
  supportCents: number;
  opposeCents: number;
};

export type DraftDonorTable = {
  proposed: DraftDonor[];
  remaining: { key: string; cents: number; rows: number; spellings: number }[];
  partyCaucus: DraftDonor[];
  sponsors: DraftSponsor[];
  organisationCents: number;
  coveredCents: number;
};

/** How many recipients a draft donor lists, by cents. */
const TOP_RECIPIENTS = 10;
/** The longest slug of a draft key: room for `state:<ST>:` and a `-<n>` within 200 characters. */
const SLUG_MAX = 180;
/** The slug of a name with no letter or digit. */
const NO_SLUG = 'unnamed';

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

type Tally = { cents: number; rows: number };

type Group = {
  readonly draftKey: string;
  readonly spellings: Map<string, Tally>;
  readonly recipients: Map<string, Tally>;
  cents: number;
  rows: number;
};

function add(map: Map<string, Tally>, key: string, cents: number): void {
  const tally = map.get(key) ?? { cents: 0, rows: 0 };
  tally.cents += cents;
  tally.rows += 1;
  map.set(key, tally);
}

/** Named rows grouped by draft key, by cents descending, then key. */
function groupRows(rows: readonly ClassifiedRow[], keyOf: (name: string) => string): Group[] {
  const groups = new Map<string, Group>();
  for (const row of rows) {
    if (row.organisationName === null) {
      continue;
    }
    const draftKey = keyOf(row.organisationName);
    let group = groups.get(draftKey);
    if (group === undefined) {
      group = { draftKey, spellings: new Map(), recipients: new Map(), cents: 0, rows: 0 };
      groups.set(draftKey, group);
    }
    group.cents += row.amountCents;
    group.rows += 1;
    add(group.spellings, row.organisationName, row.amountCents);
    add(group.recipients, row.filerId, row.amountCents);
  }
  return [...groups.values()].sort(
    (a, b) => b.cents - a.cents || byteOrder(a.draftKey, b.draftKey),
  );
}

/** Tallies by cents descending, then key in byte order. */
function byCents(map: ReadonlyMap<string, Tally>): [string, Tally][] {
  return [...map].sort(([ka, a], [kb, b]) => b.cents - a.cents || byteOrder(ka, kb));
}

/** `slug` cut at its last hyphen at or before SLUG_MAX characters. */
function cutSlug(slug: string): string {
  if (slug.length <= SLUG_MAX) {
    return slug;
  }
  const cut = slug.slice(0, SLUG_MAX + 1).lastIndexOf('-');
  return cut > 0 ? slug.slice(0, cut) : slug.slice(0, SLUG_MAX).replace(/-+$/, '');
}

/**
 * Draft donors in the group order, keyed `state:<ST>:<kebab(name)>`; a repeated slug gains `-2`,
 * `-3`. Each carries the classifier's proposal for its spellings, by cents, the first that has one.
 */
function toDonors(
  state: string,
  groups: readonly Group[],
  slugs: Set<string>,
  proposalOf: ProposalOf,
): DraftDonor[] {
  return groups.map((group) => {
    const spellings = byCents(group.spellings);
    let proposal: OrganisationProposal | null = null;
    for (const [spelling] of spellings) {
      proposal = proposalOf(spelling);
      if (proposal !== null) break;
    }
    const name = spellings[0]?.[0] ?? group.draftKey;
    const base = cutSlug(kebab(name)) || NO_SLUG;
    let slug = base;
    for (let n = 2; slugs.has(slug); n += 1) {
      slug = `${base}-${String(n)}`;
    }
    slugs.add(slug);
    return {
      key: `state:${state}:${slug}`,
      name,
      spellings: spellings.map(([spelling, tally]) => ({ spelling, ...tally })),
      cents: group.cents,
      rows: group.rows,
      filers: group.recipients.size,
      recipients: byCents(group.recipients)
        .slice(0, TOP_RECIPIENTS)
        .map(([filerId, tally]) => ({ filerId, ...tally })),
      category: proposal?.code ?? null,
      categoryQuote: proposal?.quote ?? null,
    };
  });
}

/**
 * The draft table of one state's read rows: organisations by draft key and cents until their
 * cumulative cents reach half of all named organisational cents (the key that crosses included),
 * the rest as `remaining`; party and caucus organisations and spending sponsors listed apart.
 */
export function draftDonorTable(input: {
  state: string;
  profile: StateAdapterProfile;
  rows: readonly ClassifiedRow[];
  spending: readonly StateSpendingRow[];
  /** The classifier's proposal for a filed spelling; none when absent. */
  proposal?: ProposalOf;
}): DraftDonorTable {
  const proposalOf = input.proposal ?? NO_PROPOSAL;
  const keyOf = (name: string) => draftEntityKey(name, input.state, input.profile.stateNameTokens);
  const organisations = groupRows(
    input.rows.filter((row) => row.category === 'organisation'),
    keyOf,
  );
  const organisationCents = organisations.reduce((sum, group) => sum + group.cents, 0);
  const proposedGroups: Group[] = [];
  let coveredCents = 0;
  for (const group of organisations) {
    if (organisationCents <= 0 || coveredCents * 2 >= organisationCents) {
      break;
    }
    proposedGroups.push(group);
    coveredCents += group.cents;
  }
  const remaining = organisations.slice(proposedGroups.length).map((group) => ({
    key: group.draftKey,
    cents: group.cents,
    rows: group.rows,
    spellings: group.spellings.size,
  }));
  const slugs = new Set<string>();
  const proposed = toDonors(input.state, proposedGroups, slugs, proposalOf);
  const partyCaucus = toDonors(
    input.state,
    groupRows(
      input.rows.filter((row) => row.category === 'party_caucus'),
      keyOf,
    ),
    slugs,
    proposalOf,
  );

  const sponsorGroups = new Map<
    string,
    { spellings: Map<string, number>; supportCents: number; opposeCents: number }
  >();
  for (const row of input.spending) {
    const key = keyOf(row.sponsor);
    const group = sponsorGroups.get(key) ?? {
      spellings: new Map<string, number>(),
      supportCents: 0,
      opposeCents: 0,
    };
    group.spellings.set(row.sponsor, (group.spellings.get(row.sponsor) ?? 0) + row.amountCents);
    if (row.position === 'support') {
      group.supportCents += row.amountCents;
    } else {
      group.opposeCents += row.amountCents;
    }
    sponsorGroups.set(key, group);
  }
  const sponsors = [...sponsorGroups]
    .map(([key, group]) => {
      const named = [...group.spellings].sort(([sa, a], [sb, b]) => b - a || byteOrder(sa, sb));
      return {
        key,
        name: named[0]?.[0] ?? key,
        spellings: [...group.spellings.keys()].sort(byteOrder),
        supportCents: group.supportCents,
        opposeCents: group.opposeCents,
      };
    })
    .sort(
      (a, b) =>
        b.supportCents + b.opposeCents - (a.supportCents + a.opposeCents) ||
        byteOrder(a.key, b.key),
    );

  return { proposed, remaining, partyCaucus, sponsors, organisationCents, coveredCents };
}

// ---------------------------------------------------------------------------------------------
// The out folder

/** The draft's five files, overwritten on every run. */
export const DRAFT_FILES = {
  donors: 'donors.draft.yaml',
  partyCaucus: 'party-caucus.draft.yaml',
  sponsors: 'sponsors.draft.yaml',
  links: 'links.draft.yaml',
  summary: 'summary.json',
} as const;

/** `path` with its nearest existing ancestor resolved through links (a missing tail kept as given). */
function realPath(path: string): string {
  const missing: string[] = [];
  let dir = path;
  while (!existsSync(dir)) {
    const parent = dirname(dir);
    if (parent === dir) {
      return path;
    }
    missing.unshift(basename(dir));
    dir = parent;
  }
  return join(realpathSync(dir), ...missing);
}

function inside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

/**
 * Whether the draft may write to `out`: a folder outside the repository, or one inside it that
 * `git check-ignore` reports ignored. The draft names organisations and officials, so it is never
 * written where it could be staged by accident.
 */
export function draftOutAllowed(repoRoot: string, out: string): boolean {
  const root = realPath(resolve(repoRoot));
  const target = realPath(resolve(out));
  if (!inside(root, target)) {
    return true;
  }
  // The folder or one of its parents below the root: a folder git ignores ignores what it holds.
  const paths: string[] = [];
  for (let path = target; path !== root && inside(root, path); path = dirname(path)) {
    paths.push(path);
  }
  if (paths.length === 0) {
    return false;
  }
  try {
    // Exit 0 when any of the paths is ignored (`--quiet` takes one path only).
    execFileSync('git', ['-C', root, 'check-ignore', '--', ...paths], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/** YAML text checked to read back strictly (the data files' own parser) before it is written. */
function yamlText(value: unknown, label: string): string {
  const text = stringify(value, { lineWidth: 0 });
  parseYaml(text, label);
  return text;
}

// ---------------------------------------------------------------------------------------------
// The run

function countBy<T>(items: readonly T[], key: (item: T) => string, keys: readonly string[] = []) {
  const out: Record<string, number> = Object.fromEntries(keys.map((k) => [k, 0]));
  for (const item of items) {
    const k = key(item);
    out[k] = (out[k] ?? 0) + 1;
  }
  return out;
}

async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of iterable) {
    out.push(item);
  }
  return out;
}

function errorClass(error: unknown): string {
  return error instanceof Error ? error.name.slice(0, 100) : 'UnknownError';
}

/**
 * One window per distinct proposal cycle (and chamber, by rule) holding every proposed filer of a
 * proposal with a cycle, whatever its outcome; each filer and cycle is read in one window only.
 */
function draftWindows(input: {
  rule: StateWindow['rule'];
  proposals: readonly LinkProposal[];
  persons: ReadonlyMap<string, StatePerson>;
  termYears: StateAdapterProfile['termYears'];
  statewideTermYears: number | null;
}): StateWindow[] {
  const groupOf = (personKey: string) => {
    const person = input.persons.get(personKey);
    return person === undefined ? 'house' : seatGroupOf(person);
  };
  const links: UsedLink[] = [];
  for (const proposal of input.proposals) {
    if (proposal.cycle === null) {
      continue;
    }
    links.push({
      personKey: proposal.personKey,
      filerId: proposal.filerId,
      cycle: raceCycle(input.rule, proposal.cycle),
      method: 'state_rule',
      reviewedOn: null,
      committeeName: proposal.evidence.filerName,
    });
  }
  const seen = new Set<string>();
  return windowsFor({
    rule: input.rule,
    links,
    chamberOf: (personKey) => {
      const person = input.persons.get(personKey);
      return person === undefined ? 'house' : person.chamber;
    },
    seatGroupOf: groupOf,
    termYears: input.termYears,
    statewideTermYears: input.statewideTermYears,
  })
    .map((window) => ({
      ...window,
      filerIds: window.filerIds.filter((filerId) => {
        const key = JSON.stringify([window.cycle, filerId]);
        if (seen.has(key)) {
          return false;
        }
        seen.add(key);
        return true;
      }),
    }))
    .filter((window) => window.filerIds.length > 0);
}

function donorYaml(donor: DraftDonor) {
  return {
    key: donor.key,
    name: donor.name,
    cents: donor.cents,
    rows: donor.rows,
    filers: donor.filers,
    spellings: donor.spellings.map((s) => ({ spelling: s.spelling, cents: s.cents, rows: s.rows })),
    recipients: donor.recipients.map((r) => ({
      filer_id: r.filerId,
      cents: r.cents,
      rows: r.rows,
    })),
    // Proposals for the reviewer (DATA-funding-state-donors' two optional keys; D-946).
    category: donor.category,
    category_quote: donor.categoryQuote,
  };
}

const NAME_MATCH_REVIEW = 'not_required (name_match)';

/**
 * Per person, the state's people first and then the local people grouped by jurisdiction, in
 * key order within each: the person and every proposal with its evidence.
 */
function linksYaml(
  state: string,
  persons: readonly StatePerson[],
  proposals: readonly LinkProposal[],
) {
  const byPerson = new Map<string, LinkProposal[]>();
  for (const proposal of proposals) {
    const list = byPerson.get(proposal.personKey) ?? [];
    list.push(proposal);
    byPerson.set(proposal.personKey, list);
  }
  return [...persons]
    .sort(
      (a, b) =>
        byteOrder(a.jurisdictionKey ?? '', b.jurisdictionKey ?? '') ||
        byteOrder(a.personKey, b.personKey),
    )
    .map((person) => ({
      person: person.personKey,
      name: person.name,
      role: person.role,
      office: person.officeKey,
      seat_group: seatGroupOf(person),
      // A local person's jurisdiction and seat, so a jurisdiction's proposals review together.
      ...(person.jurisdictionKey !== undefined && person.jurisdictionKey !== null
        ? { jurisdiction: person.jurisdictionKey, seat: person.localDistrict ?? null }
        : {}),
      chamber: person.chamber,
      district: person.district,
      election_year: person.electionYear,
      proposals: (byPerson.get(person.personKey) ?? [])
        .sort((a, b) => byteOrder(a.filerId, b.filerId) || (a.cycle ?? 0) - (b.cycle ?? 0))
        .map((proposal) => ({
          filer_id: proposal.filerId,
          filer_name: proposal.evidence.filerName,
          office_text: proposal.evidence.officeText,
          district: proposal.evidence.district,
          election_year: proposal.evidence.electionYear,
          cycle: proposal.cycle,
          tier: proposal.tier,
          outcome: proposal.outcome,
          agreeing_tokens: [...proposal.evidence.agreeingTokens],
          given_name_rule: proposal.evidence.givenNameRule,
          ...(proposal.outcome === 'proposed'
            ? {
                // The DATA-funding-links state entry an approval would add (D-583 item 2).
                entry:
                  proposal.cycle === null
                    ? null
                    : {
                        person: person.personKey,
                        scope: state,
                        decision: 'link',
                        cycle: proposal.cycle,
                        fec_candidate_id: null,
                        fec_committee_id: null,
                        state_filer_id: proposal.filerId,
                        link_kind: 'campaign',
                        decided_on: null,
                      },
              }
            : {}),
          ...(proposal.outcome === 'unique_name_match' ? { review: NAME_MATCH_REVIEW } : {}),
        })),
    }));
}

/**
 * `money-state --state <ST> --draft --out <dir>`: the state's draft donor table, its party and
 * caucus organisations, its spending sponsors, its link proposals and a summary, written to `out`
 * only. Exit 0 when written; 1 when refused (no adapter, no scopes.yaml entry) or failed; 2 when
 * `out` lies inside the repository and git does not ignore it. A refusal or a failure writes
 * nothing, and no donor table is needed or read.
 */
export async function runMoneyStateDraft(
  ctx: RunContext,
  state: string,
  out: string,
  deps?: Partial<MoneyStateDeps>,
): Promise<number> {
  const repoRoot = deps?.repoRoot ?? defaultRepoRoot();
  const adapters = deps?.adapters ?? STATE_ADAPTERS;
  const entry = stateAdapterFor(state, adapters);
  if (entry === null) {
    ctx.log.warn('money_state.refused', { state, reason: 'no_adapter' });
    return 1;
  }
  const funding = loadFundingFiles(repoRoot);
  const scopeEntry = funding.scopes.find((scope) => scope.scope === state);
  if (scopeEntry === undefined || scopeEntry.scope === 'federal') {
    ctx.log.warn('money_state.refused', { state, reason: 'no_scope_entry' });
    return 1;
  }
  const outDir = resolve(out);
  if (!draftOutAllowed(repoRoot, outDir)) {
    ctx.log.error('draft.out_not_ignored', { state });
    return 2;
  }
  const fail = (reason: string, fields: Record<string, unknown> = {}): number => {
    ctx.log.error('money_state.draft_failed', { state, reason, ...fields });
    return 1;
  };
  const { profile } = entry;
  const rule = scopeEntry.window_rule;

  const linkedPersonKeys = new Set(
    funding.links
      .filter((link) => link.scope === state && link.decision === 'link')
      .map((link) => link.person),
  );
  const {
    persons,
    missing,
    jurisdictions = [],
  } = await loadScopePersons(ctx, state, scopeEntry, repoRoot, { linkedPersonKeys });
  if (missing.includes('s02-known')) {
    return fail('input:s02-known');
  }
  const nicknames = await loadNicknamePairs(ctx);
  // The rules and the cache only: the draft queues nothing and writes nothing to the bucket.
  const classifier = await openLookupClassifier(
    ctx,
    await (deps?.categoryFiles ?? (() => loadCategoryFiles()))(),
  );
  const adapter = entry.create(classifier);
  let filers: StateFiler[];
  try {
    filers = await collect(adapter.filers(ctx));
  } catch (error) {
    return fail('adapter_error', { errorClass: errorClass(error), datasets: profile.datasets });
  }
  const { proposals, noFiler } = proposeLinks({
    persons,
    filers,
    profile,
    rule,
    pairs: nicknames.pairs,
    today: ctx.today,
    jurisdictions,
  });
  const personByKey = new Map(persons.map((person) => [person.personKey, person]));
  let windows: StateWindow[];
  try {
    assertStatewideProfile(rule, profile, filers);
    windows = draftWindows({
      rule,
      proposals,
      persons: personByKey,
      termYears: profile.termYears,
      statewideTermYears: profile.statewideTermYears ?? null,
    });
  } catch (error) {
    if (error instanceof ProfileInvalidError) {
      return fail('profile_invalid');
    }
    throw error;
  }
  const contributions: StateContributionRow[] = [];
  const spending: StateSpendingRow[] = [];
  try {
    adapter.planWindows?.(windows);
    for (const window of windows) {
      contributions.push(...(await collect(adapter.contributions(ctx, window))));
      if (adapter.spending !== undefined) {
        spending.push(...(await collect(adapter.spending(ctx, window))));
      }
    }
  } catch (error) {
    return fail('adapter_error', { errorClass: errorClass(error), datasets: profile.datasets });
  }
  const adapterReport = adapter.report();

  // Step 8's contract check: an individual's money leaves the adapter with no name.
  const classified = classify(contributions, profile);
  if (classified.unknownClasses.length > 0) {
    return fail('unknown_contributor_class', { codes: classified.unknownClasses.slice(0, 20) });
  }
  if (classified.contractBreaches > 0) {
    return fail('adapter_contract', { rows: classified.contractBreaches });
  }
  const table = draftDonorTable({
    state,
    profile,
    rows: classified.rows,
    spending,
    proposal: (spelling) => classifier.proposal(spelling),
  });
  const used = usedLinks({
    state,
    rule,
    proposals,
    noFiler,
    entries: funding.links.filter((link) => link.scope === state),
    filers: new Map(filers.map((filer) => [filer.filerId, filer])),
    today: ctx.today,
  });
  const unnamedOrg = classified.rows.filter(
    (row) => row.category === 'organisation' && row.organisationName === null,
  );

  const draftedOn = ctx.today;
  const summary = {
    state,
    adapter: entry.id,
    run_id: ctx.runId,
    drafted_on: draftedOn,
    persons: countBy(persons, (p) => p.role, ['officeholder', 'candidate', 'both']),
    proposals: countBy(proposals, (p) => p.outcome, [
      'proposed',
      'given_name_disagrees',
      'office_unconfirmed',
      'ambiguous',
      'unique_name_match',
    ]),
    no_filer: noFiler.length,
    queue: countBy(used.queue, (item) => item.kind, [
      'state_link_proposed',
      'state_given_name_disagrees',
      'state_office_unconfirmed',
      'state_ambiguous',
      'state_no_filer',
      'state_reviewed_filer_absent',
    ]),
    links_used: countBy(used.links, (link) => link.method, [
      'state_rule',
      'name_match',
      'auto_link',
    ]),
    link_cycle_invalid: used.counts['link_cycle_invalid'] ?? 0,
    link_cycle_missing: used.counts['link_cycle_missing'] ?? 0,
    windows: windows.length,
    rows_read: adapterReport.rowsRead,
    rows_by_category: countBy(classified.rows, (row) => row.category, [
      'organisation',
      'party_caucus',
      'individual',
      'self',
    ]),
    rows_dropped: Object.fromEntries(
      [...adapterReport.rowsDropped]
        .sort((a, b) => byteOrder(a.reason, b.reason))
        .map((row) => [row.reason, row.count]),
    ),
    duplicates_removed: adapterReport.duplicatesRemoved,
    unnamed_org: {
      rows: unnamedOrg.length,
      cents: unnamedOrg.reduce((sum, row) => sum + row.amountCents, 0),
    },
    spending_rows: spending.length,
    requests: adapterReport.requests,
    organisation_cents: table.organisationCents,
    covered_cents: table.coveredCents,
    proposed_count: table.proposed.length,
    remaining_count: table.remaining.length,
    party_caucus_count: table.partyCaucus.length,
    sponsor_count: table.sponsors.length,
  };
  const texts: [string, string][] = [
    [
      DRAFT_FILES.donors,
      yamlText(
        {
          state,
          drafted_on: draftedOn,
          organisation_cents: table.organisationCents,
          covered_cents: table.coveredCents,
          proposed: table.proposed.map(donorYaml),
          remaining: table.remaining,
        },
        DRAFT_FILES.donors,
      ),
    ],
    [
      DRAFT_FILES.partyCaucus,
      yamlText(
        { state, drafted_on: draftedOn, party_caucus: table.partyCaucus.map(donorYaml) },
        DRAFT_FILES.partyCaucus,
      ),
    ],
    [
      DRAFT_FILES.sponsors,
      yamlText(
        {
          state,
          drafted_on: draftedOn,
          sponsors: table.sponsors.map((s) => ({
            key: s.key,
            name: s.name,
            spellings: s.spellings,
            support_cents: s.supportCents,
            oppose_cents: s.opposeCents,
          })),
        },
        DRAFT_FILES.sponsors,
      ),
    ],
    [
      DRAFT_FILES.links,
      yamlText(
        { state, drafted_on: draftedOn, persons: linksYaml(state, persons, proposals) },
        DRAFT_FILES.links,
      ),
    ],
    [DRAFT_FILES.summary, `${JSON.stringify(summary, null, 2)}\n`],
  ];

  mkdirSync(outDir, { recursive: true });
  for (const [name, text] of texts) {
    const path = join(outDir, name);
    const temporary = `${path}.tmp`;
    writeFileSync(temporary, text, 'utf8');
    renameSync(temporary, path);
  }
  ctx.log.info('money_state.draft', {
    state,
    persons: persons.length,
    proposals: proposals.length,
    rowsRead: adapterReport.rowsRead,
    proposed: table.proposed.length,
    remaining: table.remaining.length,
    partyCaucus: table.partyCaucus.length,
    sponsors: table.sponsors.length,
    // Filers whose filed jurisdiction name two jurisdictions share, never placed by the local tier.
    ambiguousJurisdictionFilers: ambiguousJurisdictionFilers({ filers, profile, jurisdictions }),
  });
  return 0;
}
