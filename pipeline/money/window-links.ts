// S07 links and membership can come from different editions. Resolve every link before any
// receipt, comparison or committee total is assigned. Never create or move a person link here.
import { financeLinkKey } from '@citizenrun/shared/funding';
import { cycleOfDate, cycleOfYear } from './period.ts';
import type { LinkInputs, LinkBuild, LinkCheckedRow } from './links.ts';
import { windowPeople } from './windows.ts';
import type { WindowInputs } from './windows.ts';
import type { BFinanceFilerLink, CnRow } from './types.ts';

type Inputs = Pick<
  WindowInputs,
  | 'cycles'
  | 'currentCycle'
  | 'elections'
  | 'officeholders'
  | 'legislators'
  | 'pastLegislators'
  | 'executives'
  | 'filedCandidates'
  | 'links'
  | 'checked'
  | 'ccl'
  | 'unregistered'
>;

type Registry = {
  people: ReadonlySet<string>;
  candidates: readonly CnRow[];
  cm: LinkInputs['cm'];
  decisions: LinkInputs['links'];
  today: string;
};

function registered(
  input: Omit<Inputs, 'officeholders' | 'elections' | 'cycles'>,
  registry: Registry,
  person: string,
  rows: readonly BFinanceFilerLink[],
): boolean {
  const cycle = input.currentCycle;
  const key = `${person}|${String(cycle)}`;
  const check = input.checked.get(key);
  const candidates = rows.filter((l) => l.filer_kind === 'fec_candidate');
  const id = candidates[0]?.fec_candidate_id;
  if (
    !id ||
    candidates.length !== 1 ||
    new Set(rows.map((l) => l.source_key)).size !== rows.length ||
    rows.some(
      (l) =>
        l.checked_at.slice(0, 10) > registry.today ||
        cycleOfDate(l.checked_at.slice(0, 10)) !== cycle ||
        l.source_key !==
          financeLinkKey({ personKey: person, filerId: l.fec_committee_id ?? id, cycle }) ||
        registry.decisions.some(
          (e) =>
            e.scope === 'federal' &&
            e.cycle === cycle &&
            (e.person === person ||
              e.fec_candidate_id === id ||
              (e.fec_committee_id !== null && e.fec_committee_id === l.fec_committee_id)),
        ),
    ) ||
    !/^bioguide:[A-Z]\d{6}$/.test(person) ||
    !registry.people.has(person) ||
    !check?.candidateIdsChecked ||
    check.candidateIds.length !== 1 ||
    check.candidateIds[0] !== id ||
    input.unregistered.has(key) ||
    rows.some((l) => l.method !== 'congress_legislators' || l.fec_candidate_id !== id) ||
    input.links.some((l) => l.person_key !== person && l.fec_candidate_id === id) ||
    input.legislators.some((l) => l.fecIds.includes(id)) ||
    input.filedCandidates.some((f) => f.fecCandidateId === id)
  )
    return false;

  // https://www.fec.gov/campaign-finance-data/candidate-master-file-description/
  // C is statutory for this election. Never use F (future), P (prior), or N.
  // Accept both even-year regular/special elections and odd-year special elections of this cycle.
  const entries = registry.candidates.filter((c) => c.cycle === cycle && c.candidateId === id);
  const cn = entries[0];
  if (
    entries.length !== 1 ||
    cn?.status !== 'C' ||
    cn.electionYear === null ||
    cycleOfYear(cn.electionYear) !== cycle ||
    (cn.office !== 'H' && cn.office !== 'S') ||
    !id.startsWith(cn.office)
  )
    return false;

  // Candidate-only spending does not require a committee. Each actual campaign link must
  // still be the same designation in this election's CCL, with any principal confirmed by CN.
  return rows.every((link) => {
    if (link.filer_kind === 'fec_candidate') return true;
    const designation = link.fec_designation;
    const committee = link.fec_committee_id;
    if (
      link.filer_kind !== 'fec_committee' ||
      link.link_kind !== 'campaign' ||
      committee === null ||
      input.links.some(
        (l) => l.person_key !== person && l.cycle === cycle && l.fec_committee_id === committee,
      ) ||
      (designation !== 'P' && designation !== 'A') ||
      (designation === 'P') !== (committee === cn.principalCommitteeId)
    )
      return false;
    const records = registry.cm.filter((cm) => cm.cycle === cycle && cm.committeeId === committee);
    const record = records[0];
    if (
      records.length !== 1 ||
      !record ||
      record.candidateId !== id ||
      record.name !== link.committee_name ||
      record.designation !== designation ||
      record.type !== cn.office ||
      record.type !== link.fec_committee_type
    )
      return false;
    const matches = input.ccl.filter((c) => c.cycle === cycle && c.committeeId === committee);
    if (matches.length === 0) return false;
    const electionYears = new Set<number>();
    return matches.every((match) => {
      if (
        match.candidateId !== id ||
        match.candidateElectionYear === null ||
        cycleOfYear(match.candidateElectionYear) !== cycle ||
        match.fecElectionYear !== cycle ||
        match.designation !== designation ||
        electionYears.has(match.candidateElectionYear)
      ) {
        return false;
      }
      electionYears.add(match.candidateElectionYear);
      return true;
    });
  });
}

export async function windowLinks(input: Inputs, readRegistry: () => Promise<Registry>) {
  const { filingsOf, legislatorByKey } = windowPeople(input);
  const executiveByKey = new Set((input.executives ?? []).map((e) => e.personKey));
  const pastByKey = new Set((input.pastLegislators ?? []).map((m) => m.personKey));
  const loaded = new Set(input.cycles);
  const ordinary = (person: string) =>
    legislatorByKey.has(person) || filingsOf.has(person) || executiveByKey.has(person);
  const historical = (person: string, cycle: number) =>
    cycle < input.currentCycle && pastByKey.has(person);
  const unmatched = new Map<string, BFinanceFilerLink[]>();
  for (const link of input.links) {
    if (
      link.scope !== 'federal' ||
      link.cycle !== input.currentCycle ||
      !loaded.has(link.cycle) ||
      !/^bioguide:[A-Z]\d{6}$/.test(link.person_key) ||
      ordinary(link.person_key)
    )
      continue;
    const rows = unmatched.get(link.person_key) ?? [];
    rows.push(link);
    unmatched.set(link.person_key, rows);
  }
  const statutoryCandidates = new Set<string>();
  if (unmatched.size > 0) {
    const registry = await readRegistry();
    for (const [person, rows] of unmatched) {
      if (registered(input, registry, person, rows)) statutoryCandidates.add(person);
    }
  }
  const held = new Set<string>();
  const links = input.links.filter((l) => {
    if (
      l.scope !== 'federal' ||
      (loaded.has(l.cycle) &&
        (ordinary(l.person_key) ||
          historical(l.person_key, l.cycle) ||
          (l.cycle === input.currentCycle && statutoryCandidates.has(l.person_key))))
    )
      return true;
    held.add(`${l.person_key}|${String(l.cycle)}`);
    return false;
  });
  return {
    links,
    statutoryCandidates,
    heldLinks: input.links.length - links.length,
    heldCycles: held.size,
  };
}

/**
 * Recheck a prior Congress campaign when the member has left the current roster. Never
 * propagate a link into a new financial period, expand it to additional committees, or
 * change its original proof date. Any reviewed decision for this campaign takes precedence.
 */
export async function continueCampaigns(
  input: LinkInputs,
  built: Pick<LinkBuild, 'rows' | 'checked'>,
  today: string,
  proof: () => Promise<{ people: ReadonlySet<string>; checked: readonly LinkCheckedRow[] } | null>,
): Promise<{ rows: BFinanceFilerLink[]; checked: LinkCheckedRow[] } | null> {
  const cycle = cycleOfDate(today);
  const held = new Set(input.legislators.map((l) => l.personKey));
  for (const row of built.rows) if (row.cycle === cycle) held.add(row.person_key);
  for (const row of built.checked) if (row.cycle === cycle) held.add(row.personKey);
  const prior = new Map<string, BFinanceFilerLink[]>();
  if (input.loadedCycles.includes(cycle)) {
    for (const link of input.previous) {
      if (
        link.scope !== 'federal' ||
        link.cycle !== cycle ||
        held.has(link.person_key) ||
        !link.person_key.startsWith('bioguide:')
      )
        continue;
      const rows = prior.get(link.person_key) ?? [];
      rows.push(link);
      prior.set(link.person_key, rows);
    }
  }
  const rows: BFinanceFilerLink[] = [];
  const checked: LinkCheckedRow[] = [];
  if (!prior.size) return { rows, checked };
  const evidence = await proof();
  if (evidence === null) return null;
  const links = [...input.previous, ...built.rows];
  for (const [person, group] of prior) {
    const checks = evidence.checked.filter((c) => c.personKey === person && c.cycle === cycle);
    const check = checks[0];
    if (checks.length !== 1 || !check) continue;
    const verified = registered(
      {
        currentCycle: cycle,
        legislators: input.legislators,
        filedCandidates: input.filedCandidates,
        links,
        checked: new Map([[`${person}|${String(cycle)}`, check]]),
        ccl: input.ccl,
        unregistered: new Set(),
      },
      {
        people: evidence.people,
        candidates: input.cn,
        today,
        decisions: input.links,
        cm: input.cm,
      },
      person,
      group,
    );
    if (!verified) continue;
    rows.push(...group);
    checked.push(check);
  }
  return { rows, checked };
}
