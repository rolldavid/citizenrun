// Only the party printed with a named serving official. Never infer from a race,
// a voter file, the party of a predecessor or the body's majority.
import { looksPersonal } from '@citizenrun/shared';
import type { DirectoryHolder } from '../../stages/local/state.ts';
import { MD_MANUAL } from './md.ts';
import { PA_DCED_OFFICIALS } from './pa.ts';
import { paEvidence } from './pa-statewide.ts';
import type { DirectoryRow } from './types.ts';

type Party = NonNullable<DirectoryHolder['roster_party']>;
const manualPage =
  /^https:\/\/msa\.maryland\.gov\/msa\/mdmanual\/(?:36loc|37mun)\/[a-z0-9]+\/html\/[a-z0-9]+\.html$/u;

export function officialPartyLabel(row: DirectoryRow): Party | null {
  if (row.directory === MD_MANUAL.key && row.selection === 'elected')
    return row.party === 'D' ? 'democratic' : row.party === 'R' ? 'republican' : null;
  if (row.directory === PA_DCED_OFFICIALS.key && row.selection !== 'appointed') {
    if (row.party === 'Democrat' || row.party === 'Democratic') return 'democratic';
    if (row.party === 'Republican') return 'republican';
  }
  return null;
}

function maryland(row: DirectoryHolder, name: string): Party | null {
  // A previous read retained the entire member line but not the separate label.
  // Recover only the original parser's unambiguous "Name (D)" form.
  if (
    !manualPage.test(row.source_url) ||
    !row.quote.startsWith(name) ||
    row.quote.match(/\([A-Z]\)/gu)?.length !== 1
  )
    return null;
  const marker = /^ \(([DR])\)(?:,|\s|$)/u.exec(row.quote.slice(name.length));
  const year = /\b(\d{4})\s*\.?$/u.exec(row.quote)?.[1];
  if (!marker || (year && year !== row.term_end?.slice(0, 4))) return null;
  const party = marker[1] === 'D' ? 'democratic' : 'republican';
  return row.roster_party === undefined || row.roster_party === party ? party : null;
}

const paKinds = new Map([
  ['county', ['COUNTY, Counties']],
  ['borough', ['BORO, Boroughs', 'BOROUGH, Boroughs']],
  ['city', ['CITY, Cities']],
  ['town', ['TOWN, Towns']],
  [
    'township',
    [
      'TWP, First Class Townships',
      'TWP, Second Class Townships',
      'TOWNSHIP, First Class Townships',
      'TOWNSHIP, Second Class Townships',
    ],
  ],
]);

function pennsylvania(row: DirectoryHolder, name: string, today: string): Party | null {
  // Require an actual political-affiliation column and its exact place in the
  // report. Limit last-update evidence to a year even when the export is fresh.
  if (
    row.source_url !== PA_DCED_OFFICIALS.url ||
    !row.roster_party ||
    !row.as_of ||
    row.as_of > row.read_on ||
    !(Date.parse(today) - Date.parse(row.as_of) <= 365 * 86400000) ||
    !row.office_title ||
    !row.unit_kind ||
    !row.term_end ||
    !/^\d{4}$/u.test(row.term_end)
  )
    return null;
  if (row.quote.includes(' … ')) {
    // Statewide workbook. Recheck the official code and municipal class,
    // county review holds, turnover and exact update date before crediting
    // the party column. Placement separately requires the complete board.
    const source = paEvidence(row.quote, today)?.row;
    return source?.holder?.full === name &&
      source.holder.first === row.first &&
      source.holder.last === row.last &&
      source.holder.middle === row.middle &&
      source.holder.suffix === row.suffix &&
      source.unit.name === row.unit_name &&
      source.unit.kind === row.unit_kind &&
      source.officeTitle === row.office_title &&
      source.asOf === row.as_of &&
      source.termEnd === row.term_end &&
      source.role === row.role &&
      row.seat === null &&
      officialPartyLabel(source) === row.roster_party
      ? row.roster_party
      : null;
  }
  // County-only CSV verification keeps its original, narrower role list.
  if (!/^(?:Mayor \/ Executive|Council Member|Commissioner|Supervisor)$/u.test(row.office_title))
    return null;
  const labels = row.roster_party === 'democratic' ? ['Democrat', 'Democratic'] : ['Republican'];
  const prefixes = paKinds.get(row.unit_kind);
  return prefixes?.some((suffix) =>
    labels.some(
      (label) =>
        row.quote ===
        [row.unit_name + ' ' + suffix, row.office_title, name, label, row.term_end].join(', '),
    ),
  )
    ? row.roster_party
    : null;
}

export function verifiedOfficialParty(
  row: DirectoryHolder,
  state: string | undefined,
  today: string,
  checkedAt: string,
  refreshDays: number,
): Party | null {
  if (
    !row.name ||
    !row.unit_kind ||
    !row.term_end ||
    row.term_end <= today.slice(0, row.term_end.length) ||
    !/^(?:20\d{2})(?:-(?:0[1-9]|1[012]))?$/u.test(row.term_end) ||
    row.term_start !== null ||
    row.read_on > today ||
    row.read_on !== checkedAt.slice(0, 10) ||
    !(Date.parse(today) - Date.parse(row.read_on) <= refreshDays * 86400000) ||
    row.saved_at !== undefined ||
    looksPersonal(row.quote) ||
    /\b(?:appointed|acting|interim|former|elect|resigned|vacant)\b/iu.test(row.quote)
  )
    return null;
  if (state === 'MD' && row.directory === MD_MANUAL.key) return maryland(row, row.name);
  if (state === 'PA' && row.directory === PA_DCED_OFFICIALS.key)
    return pennsylvania(row, row.name, today);
  return null;
}
