// The pure core of stage 9's holders (PIPE-people-photos): stage 2's people re-emitted, the
// statewide holders of a template's statewide offices (D-315) from the Open States executive files
// and Wikidata, with the executives' `since` and `term_end` checked against the entry's cited term
// start (A10), the holders of stage 6's roster findings, every person's aliases, and the photo
// candidates.
import { rulesFor } from '@citizenrun/rules';
import type { StateRules } from '@citizenrun/rules';
import {
  BOfficeholderSchema,
  BPersonAliasSchema,
  BPersonSchema,
  nameKey,
  parseName,
  personSlug,
} from '@citizenrun/shared';
import type { BOfficeholder, BPerson, BPersonAlias } from '@citizenrun/shared';
import type { HolderRow } from '../../extract/stage6-files.ts';
import type { ConflictRow } from '../../lib/conflicts.ts';
import type { PartiesFile, PhotoTermsEntry } from '../../lib/data-files.ts';
import { normaliseParty } from '../../lib/party.ts';
import { executiveOfficeType, isCurrentRole } from '../../sources/openstates-executive.ts';
import type { ExecutiveOfficeType, ExecutivePerson } from '../../sources/openstates-executive.ts';
import type { WikidataHolder } from '../../sources/wikidata.ts';
import { wikipediaTitle } from '../../sources/wikimedia.ts';
import type { TemplateOutput } from '../../templates/output.ts';
import type { OfficeEntry } from '../../templates/schema.ts';
import { holderDates, successorYearOf } from '../s02-known.ts';
import type { HolderDateRule, HolderDateSource, HolderDates } from '../s02-known.ts';
import { contestsInWindow } from '../shared/contests.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { PersonSourceRow } from '../shared/person-source.ts';
import { executivePartyEvidence } from './party.ts';
import type { PartyEvidence } from './party.ts';
import type { PhotoCandidate } from './photos.ts';
import { rosterHolders } from './roster.ts';

export type PeopleInput = {
  readonly state: string;
  readonly today: string;
  readonly now: Date;
  readonly knownPeople: readonly BPerson[]; // stage-out/s02-known/<ST>/
  readonly knownSources: readonly PersonSourceRow[];
  readonly coopPeople: readonly BPerson[]; // stage-out/s02-coops/<ST>/
  readonly template: TemplateOutput | null; // stage-out/s03-templates/<ST>/
  readonly officeRefs: readonly OfficeRefRow[]; // stage-out/s02-known, s02-coops and s04-expand/<ST>/
  readonly executives: readonly ExecutivePerson[]; // already filtered to the state's folder
  readonly wikidata: ReadonlyMap<string, readonly WikidataHolder[]>; // by template entry key
  readonly parties: PartiesFile; // data/parties.yaml, for normaliseParty
  readonly holderRows: readonly HolderRow[]; // stage-out/s06-extract/<ST>/holders
  readonly photoTerms: readonly PhotoTermsEntry[]; // data/photo_terms.yaml
  /** The state's rules module, for the successor's election; absent: rulesFor(state). */
  readonly rules?: StateRules | null;
};

export type HoldersOutput = {
  readonly people: readonly BPerson[];
  readonly aliases: readonly BPersonAlias[];
  readonly officeholders: readonly BOfficeholder[];
  readonly candidates: readonly PhotoCandidate[];
  readonly counts: Record<string, number>;
  /** The statewide term ends whose two sources disagree (`reports/conflicts/s09-people/<ST>`). */
  readonly conflicts: readonly ConflictRow[];
  /** The party evidence of the people this step reads a party for (the executives), by person key (D-944). */
  readonly partyEvidence: ReadonlyMap<string, readonly PartyEvidence[]>;
};

/** A gap longer than this between one role's end and the next role's start breaks a run (A10). */
const ROLE_GAP_DAYS = 31;
const MS_PER_DAY = 86_400_000;

const OPENSTATES_PEOPLE_TREE = 'https://github.com/openstates/people/tree/main/data';

function dayNumber(date: string): number {
  return Date.parse(`${date}T00:00:00.000Z`) / MS_PER_DAY;
}

/**
 * The person's current holding of an executive role (PIPE-people-photos holders rule 2): `since`
 * the earliest `start_date` of the unbroken run of that role ending with the current one, and
 * `termEnd` the current role's `end_date`. Another role, or a gap of more than 31 days, breaks the
 * run. Null when no role of that kind is current on `today`.
 */
export function executiveTerms(
  person: ExecutivePerson,
  role: ExecutiveOfficeType,
  today: string,
): { since: string | null; termEnd: string | null } | null {
  const ordered = [...person.roles].sort((a, b) => {
    const left = a.startDate ?? '';
    const right = b.startDate ?? '';
    return left < right ? -1 : left > right ? 1 : 0;
  });
  const holds = (r: ExecutivePerson['roles'][number]): boolean =>
    executiveOfficeType(r.type) === role;
  let at = -1;
  ordered.forEach((r, i) => {
    if (holds(r) && isCurrentRole(r, today)) {
      at = i;
    }
  });
  const current = ordered[at];
  if (current === undefined) {
    return null;
  }
  let first = current;
  for (let i = at - 1; i >= 0; i -= 1) {
    const previous = ordered[i];
    if (
      previous === undefined ||
      !holds(previous) ||
      previous.endDate === null ||
      first.startDate === null ||
      dayNumber(first.startDate) - dayNumber(previous.endDate) > ROLE_GAP_DAYS
    ) {
      break;
    }
    first = previous;
  }
  return { since: first.startDate, termEnd: current.endDate };
}

/** An executive's dates with the executive files' proof, or null when no role of the kind is current. */
function executiveSource(
  person: ExecutivePerson,
  role: ExecutiveOfficeType,
  input: PeopleInput,
): HolderDateSource | null {
  const terms = executiveTerms(person, role, input.today);
  if (terms === null) {
    return null;
  }
  return {
    since: terms.since,
    termEnd: terms.termEnd,
    sourceUrl: `${OPENSTATES_PEOPLE_TREE}/${input.state.toLowerCase()}/executive`,
    sinceQuote: `${person.id}, start_date ${terms.since ?? ''}`,
    termEndQuote: `${person.id}, end_date ${terms.termEnd ?? ''}`,
    checkedAt: input.now.toISOString(),
  };
}

/** The statewide entry's cited term start and the year of its successor's election, or null. */
function statewideRule(
  input: PeopleInput,
  entry: OfficeEntry,
  ref: OfficeRefRow,
): HolderDateRule | null {
  const template = input.template;
  const node = entry.term_start;
  if (template === null || node === null) {
    return null;
  }
  const index = template.template.statewide.indexOf(entry);
  const rules = input.rules === undefined ? rulesFor(input.state) : input.rules;
  const contests =
    rules !== null && ref.schedule !== null && ref.track_set !== null
      ? contestsInWindow(ref, input.state, rules, input.today)
      : [];
  const electionYear = successorYearOf(contests, node.value, input.today);
  if (index < 0 || electionYear === null) {
    return null;
  }
  return { node, mark: template.grounded[`statewide.${String(index)}.term_start`], electionYear };
}

const LIEUTENANT_GOVERNOR = /lieutenant governor/i;

/** The executive role a statewide entry is held by, or null for an entry Open States does not list. */
export function executiveRoleOf(
  entry: Pick<OfficeEntry, 'office_type' | 'title'>,
): ExecutiveOfficeType | null {
  switch (entry.office_type) {
    case 'governor':
    case 'secretary-of-state':
    case 'attorney-general':
      return entry.office_type;
    case 'statewide-executive-other':
      return LIEUTENANT_GOVERNOR.test(entry.title) ? 'lieutenant_governor' : null;
    default:
      return null;
  }
}

/** A statewide entry and the stage 4 office it made. */
export type StatewideOffice = { readonly entry: OfficeEntry; readonly ref: OfficeRefRow };

/** The template's statewide entries that stage 4's `office_refs` holds an office for. */
export function statewideOffices(
  state: string,
  template: TemplateOutput | null,
  officeRefs: readonly OfficeRefRow[],
): readonly StatewideOffice[] {
  if (template === null) {
    return [];
  }
  const out: StatewideOffice[] = [];
  for (const entry of template.template.statewide) {
    const ref = officeRefs.find(
      (row) =>
        row.origin === 's04-expand' &&
        row.jurisdiction_key === `state:${state}` &&
        row.template_key === entry.key,
    );
    if (ref !== undefined) {
      out.push({ entry, ref });
    }
  }
  return out;
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

const nullIfBlank = (value: string | null | undefined): string | null =>
  value === null || value === undefined || value.trim() === '' ? null : value.trim();

function newPerson(opts: {
  key: string;
  name: string;
  first: string | null;
  middle: string | null;
  last: string | null;
  suffix: string | null;
  party: string | null;
  dataset: string;
}): BPerson {
  return BPersonSchema.parse({
    source_key: opts.key,
    slug: personSlug(opts.name, opts.key),
    name: opts.name,
    first_name: opts.first,
    middle_name: opts.middle,
    last_name: opts.last,
    suffix: opts.suffix,
    party: opts.party,
    photo: null,
    website: null,
    roster_only: false,
    origin: { created_by: 'bundle', key: opts.key, datasets: [opts.dataset] },
  });
}

function executivePerson(person: ExecutivePerson, parties: PartiesFile): BPerson {
  const key = `openstates:${person.id}`;
  const parsed = parseName(person.name, 'first_last');
  return newPerson({
    key,
    name: person.name,
    first: person.givenName ?? parsed.first,
    middle: person.givenName === null && person.familyName === null ? parsed.middle : null,
    last: person.familyName ?? parsed.last,
    suffix: person.familyName === null ? parsed.suffix : null,
    party: person.party === null ? null : normaliseParty(person.party, parties),
    dataset: 'openstates-people',
  });
}

function wikidataPerson(holder: WikidataHolder): BPerson {
  const parts = parseName(holder.label, 'first_last');
  return newPerson({
    key: `wikidata:${holder.personQid}`,
    name: holder.label,
    first: parts.first,
    middle: parts.middle,
    last: parts.last,
    suffix: parts.suffix,
    party: null,
    dataset: 'wikidata',
  });
}

function titlesOf(urls: readonly string[]): string[] {
  const titles: string[] = [];
  for (const url of urls) {
    const title = wikipediaTitle(url);
    if (title !== null && !titles.includes(title)) {
      titles.push(title);
    }
  }
  return titles;
}

function officeholder(
  ref: OfficeRefRow,
  personKey: string,
  dates: HolderDates | null = null,
): BOfficeholder {
  return BOfficeholderSchema.parse({
    source_key: `${ref.slug}|${personKey}|`,
    office_key: ref.slug,
    person_key: personKey,
    seat_label: null,
    since: dates?.since ?? null,
    until: null,
    term_end: dates?.term_end ?? null,
    seat_up_next: null,
    term_limited: null,
    not_running: null,
    cash_on_hand_cents: null,
    cash_as_of: null,
    cash_source_url: null,
    field_meta: dates?.field_meta ?? {},
  });
}

/**
 * Stage 9's people, aliases, statewide and roster officeholders and photo candidates for one state.
 * Stage 2's people are re-emitted unchanged (their officeholders stay stage 2's); a statewide office
 * with more holders than seats gets none (never a guess); co-op directors and roster people get no
 * photo candidate (D-333).
 */
export function buildHolders(input: PeopleInput): HoldersOutput {
  const counts: Record<string, number> = {
    statewide: 0,
    executives: 0,
    executive_ambiguous: 0,
    wikidata: 0,
    wikidata_ambiguous: 0,
    holders_since_known: 0,
    holders_term_end_known: 0,
    holders_term_end_agree: 0,
    holders_term_end_conflict: 0,
  };
  const conflicts: ConflictRow[] = [];
  const partyEvidence = new Map<string, PartyEvidence[]>();
  const people = new Map<string, BPerson>();
  for (const person of [...input.knownPeople, ...input.coopPeople]) {
    if (!people.has(person.source_key)) {
      people.set(person.source_key, person);
    }
  }
  const sources = new Map(input.knownSources.map((row) => [row.person_key, row]));
  const candidates = new Map<string, { bioguide: string | null; titles: string[] }>();
  for (const person of input.knownPeople) {
    const row = sources.get(person.source_key);
    candidates.set(person.source_key, {
      bioguide: row?.bioguide ?? null,
      titles: titlesOf(row?.wikipedia_urls ?? []),
    });
  }
  const addCandidateTitles = (key: string, titles: readonly string[]) => {
    const known = candidates.get(key);
    if (known === undefined) {
      candidates.set(key, { bioguide: null, titles: [...titles] });
      return;
    }
    for (const title of titles) {
      if (!known.titles.includes(title)) {
        known.titles.push(title);
      }
    }
  };

  const officeholders = new Map<string, BOfficeholder>();
  for (const { entry, ref } of statewideOffices(input.state, input.template, input.officeRefs)) {
    const role = executiveRoleOf(entry);
    const held: {
      person: BPerson;
      titles: readonly string[];
      source: HolderDateSource | null;
    }[] = [];
    if (role !== null) {
      const holders = input.executives.filter((person) =>
        person.roles.some(
          (r) => executiveOfficeType(r.type) === role && isCurrentRole(r, input.today),
        ),
      );
      if (holders.length > ref.seats) {
        counts.executive_ambiguous = (counts.executive_ambiguous ?? 0) + 1;
        continue;
      }
      for (const person of holders) {
        const row = executivePerson(person, input.parties);
        held.push({
          person: row,
          titles: titlesOf([...person.links, ...person.sources]),
          source: executiveSource(person, role, input),
        });
        const item = executivePartyEvidence(person, {
          state: input.state,
          checkedAt: input.now.toISOString(),
          parties: input.parties,
        });
        if (item !== null && !partyEvidence.has(row.source_key)) {
          partyEvidence.set(row.source_key, [item]);
        }
      }
      counts.executives = (counts.executives ?? 0) + holders.length;
    } else if (entry.wikidata_position !== null) {
      const holders = input.wikidata.get(entry.key);
      if (holders === undefined) {
        continue;
      }
      if (holders.length > ref.seats) {
        counts.wikidata_ambiguous = (counts.wikidata_ambiguous ?? 0) + 1;
        continue;
      }
      for (const holder of holders) {
        held.push({
          person: wikidataPerson(holder),
          titles: holder.enwikiTitle === null ? [] : [holder.enwikiTitle],
          source: null,
        });
      }
      counts.wikidata = (counts.wikidata ?? 0) + holders.length;
    }
    const rule = role === null ? null : statewideRule(input, entry, ref);
    for (const { person, titles, source } of held) {
      if (!people.has(person.source_key)) {
        people.set(person.source_key, person);
      }
      addCandidateTitles(person.source_key, titles);
      const dates =
        source === null
          ? null
          : holderDates(`${ref.slug}|${person.source_key}|`, source, rule, input.now);
      const row = officeholder(ref, person.source_key, dates);
      if (!officeholders.has(row.source_key)) {
        if (dates !== null) {
          if (dates.since !== null)
            counts.holders_since_known = (counts.holders_since_known ?? 0) + 1;
          if (dates.term_end !== null) {
            counts.holders_term_end_known = (counts.holders_term_end_known ?? 0) + 1;
          }
          if (dates.agree) counts.holders_term_end_agree = (counts.holders_term_end_agree ?? 0) + 1;
          if (dates.conflict !== null) {
            counts.holders_term_end_conflict = (counts.holders_term_end_conflict ?? 0) + 1;
            conflicts.push(dates.conflict);
          }
        }
        officeholders.set(row.source_key, row);
        counts.statewide = (counts.statewide ?? 0) + 1;
      }
    }
  }

  // Stage 6's rosters, with the statewide holders found above (D-315).
  const statewideHolders = new Map<string, { personKey: string; nameKey: string | null }[]>();
  for (const row of officeholders.values()) {
    const person = people.get(row.person_key);
    const list = statewideHolders.get(row.office_key) ?? [];
    list.push({
      personKey: row.person_key,
      nameKey: person === undefined ? null : nameKey(person.first_name, person.last_name),
    });
    statewideHolders.set(row.office_key, list);
  }
  const roster = rosterHolders({
    state: input.state,
    holderRows: input.holderRows,
    officeRefs: input.officeRefs,
    statewideHolders,
    photoTerms: input.photoTerms,
  });
  for (const person of roster.people) {
    if (!people.has(person.source_key)) {
      people.set(person.source_key, person);
    }
  }
  for (const row of roster.officeholders) {
    if (!officeholders.has(row.source_key)) {
      officeholders.set(row.source_key, row);
    }
  }
  for (const [name, value] of Object.entries(roster.counts)) {
    counts[name] = (counts[name] ?? 0) + value;
  }

  const aliases = new Map<string, BPersonAlias>();
  for (const alias of roster.aliases) {
    aliases.set(alias.source_key, alias);
  }
  for (const person of people.values()) {
    const values = [
      person.name,
      person.first_name !== null && person.last_name !== null
        ? `${person.first_name} ${person.last_name}`
        : null,
      sources.get(person.source_key)?.nickname_alias ?? null,
    ];
    for (const value of values) {
      const alias = nullIfBlank(value)?.replace(/\s+/g, ' ');
      if (alias === undefined) {
        continue;
      }
      const sourceKey = `${person.source_key}|${alias}`;
      if (!aliases.has(sourceKey)) {
        aliases.set(
          sourceKey,
          BPersonAliasSchema.parse({ source_key: sourceKey, person_key: person.source_key, alias }),
        );
      }
    }
  }

  const sortBy = <T extends { source_key: string }>(rows: Iterable<T>): T[] =>
    [...rows].sort((a, b) => byteOrder(a.source_key, b.source_key));
  return {
    people: sortBy(people.values()),
    aliases: sortBy(aliases.values()),
    officeholders: sortBy(officeholders.values()),
    candidates: [...candidates]
      .sort(([a], [b]) => byteOrder(a, b))
      .map(([personKey, { bioguide, titles }]) => ({
        personKey,
        bioguide,
        wikipediaTitles: titles,
      })),
    counts,
    conflicts: [...conflicts].sort((a, b) => byteOrder(a.row_key, b.row_key)),
    partyEvidence,
  };
}
