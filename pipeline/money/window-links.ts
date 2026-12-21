// S07 links and membership can come from different editions. Resolve every link before any
// receipt, comparison or committee total is assigned. Never create or move a person link here.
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
  | 'filedCandidates'
  | 'links'
  | 'checked'
  | 'ccl'
  | 'unregistered'
>;

type Registry = { people: ReadonlySet<string>; candidates: readonly CnRow[] };

function registered(
  input: Inputs,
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
  const entries = registry.candidates.filter((c) => c.cycle === cycle && c.candidateId === id);
  const cn = entries[0];
  if (
    entries.length !== 1 ||
    cn?.status !== 'C' ||
    cn.electionYear !== cycle ||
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
    const matches = input.ccl.filter((c) => c.cycle === cycle && c.committeeId === committee);
    return (
      matches.length === 1 &&
      matches[0]?.candidateId === id &&
      matches[0].candidateElectionYear === cycle &&
      matches[0].fecElectionYear === cycle &&
      matches[0].designation === designation
    );
  });
}

export async function windowLinks(input: Inputs, readRegistry: () => Promise<Registry>) {
  const { filingsOf, legislatorByKey } = windowPeople(input);
  const loaded = new Set(input.cycles);
  const ordinary = (person: string) => legislatorByKey.has(person) || filingsOf.has(person);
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
