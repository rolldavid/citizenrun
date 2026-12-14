// The campaign websites of the Virginia candidate list pages (PIPE-campaign-links source 2). The
// pages' `Campaign Website` column is read with the row's identity columns only; the campaign's
// email, phone and address columns are never read (D-084). Each website is returned under the
// filing key `parse` of adapter.ts gives the row, built the same way.
import { parse as parseCsv } from 'csv-parse/sync';
import type { AllowedFilingRow } from '@citizenrun/shared';
import { filingKey } from '../../filing-key.ts';
import { websiteUrl } from '../../links.ts';
import type { LinkSource, LinksResult, ParsedLink } from '../../links.ts';
import { nameParts } from '../../name-parts.ts';
import { PRESENCE_STATUS } from '../../status-map.ts';
import { FilingFormatError } from '../../types.ts';
import type { ParseContext } from '../../types.ts';
import { VA_COLUMNS, VA_NAME_FORMAT } from './adapter.ts';
import { resolveOffice } from './contest-map.ts';
import { resolveVaElection } from './elections.ts';
import { VA_SOURCE_ID, VA_STATE } from './pages.ts';
import { vaParty } from './status-map.ts';

const HEADER: readonly string[] = ['PartUrl', 'PartLabel', ...VA_COLUMNS];

function at(column: string): number {
  return HEADER.indexOf(column);
}

/** The columns read: the website and the identity columns adapter.ts builds the filing key from. */
const COLUMN = {
  url: 0,
  label: 1,
  locality: at('Locality'),
  office: at('Office Title'),
  district: at('District'),
  party: at('Candidate Party'),
  name: at('Candidate Name'),
  incumbent: at('Incumbent'),
  website: at('Campaign Website'),
} as const;

const MIN_FIELDS = COLUMN.incumbent + 1;
const INCUMBENT = /^(?:yes|no)$/i;
const STATEWIDE_JURISDICTION = 'Virginia';
const BOM = String.fromCharCode(0xfeff);

function cell(record: readonly string[], index: number): string {
  return (record[index] ?? '').trim();
}

/** The row's filing key, as adapter.ts's `parse` computes it, or null when the row is not a filing. */
function rowFilingKey(record: readonly string[], parse: ParseContext): string | null {
  if (record.length < MIN_FIELDS || record.length > HEADER.length) {
    return null;
  }
  const url = cell(record, COLUMN.url);
  const label = cell(record, COLUMN.label);
  const name = cell(record, COLUMN.name);
  const office = cell(record, COLUMN.office);
  if (
    url === '' ||
    name === '' ||
    office === '' ||
    !INCUMBENT.test(cell(record, COLUMN.incumbent))
  ) {
    return null;
  }
  const first = resolveVaElection(label, null, parse);
  if (first === null) {
    return null;
  }
  const locality = cell(record, COLUMN.locality);
  const district = cell(record, COLUMN.district);
  const draft: AllowedFilingRow = {
    name,
    ...nameParts(name, VA_NAME_FORMAT),
    office_text: office,
    district_text: district === '' ? null : district,
    jurisdiction_text: locality === '' ? STATEWIDE_JURISDICTION : locality,
    party: vaParty(cell(record, COLUMN.party)),
    filed_on: null,
    status: PRESENCE_STATUS.VA,
    election_date: first.date,
    source_url: url,
  };
  const election = resolveVaElection(label, resolveOffice(draft, parse), parse) ?? first;
  return filingKey({
    state: VA_STATE,
    source: VA_SOURCE_ID,
    electionDate: election.date,
    officeText: office,
    rawName: name,
  });
}

/** Pure: the combined list body to each filing's website, one per filing key and URL. */
export function parseVaLinks(raw: Uint8Array, parse: ParseContext): LinksResult {
  let text = new TextDecoder('utf-8').decode(raw);
  if (text.startsWith(BOM)) {
    text = text.slice(BOM.length);
  }
  let records: string[][];
  try {
    records = parseCsv(text, { relax_column_count: true, skip_empty_lines: true });
  } catch {
    throw new FilingFormatError('the body is not a CSV file');
  }
  const [header, ...data] = records;
  if (
    header === undefined ||
    header.length !== HEADER.length ||
    header.some((column, index) => column.trim() !== HEADER[index])
  ) {
    throw new FilingFormatError('the header is not the combined list header');
  }
  const links = new Map<string, ParsedLink>();
  let refused = 0;
  let errors = 0;
  for (const record of data) {
    const website = websiteUrl(record[COLUMN.website] ?? '');
    if (website.kind === 'empty') {
      continue;
    }
    if (website.kind === 'refused') {
      refused += 1;
      continue;
    }
    if (website.kind === 'invalid') {
      errors += 1;
      continue;
    }
    const key = rowFilingKey(record, parse);
    if (key === null) {
      errors += 1;
      continue;
    }
    const id = `${key}\n${website.url}`;
    if (!links.has(id)) {
      links.set(id, {
        filing_key: key,
        url: website.url,
        source_url: cell(record, COLUMN.url),
        quote: cell(record, COLUMN.website),
      });
    }
  }
  return { links: [...links.values()], refused, errors };
}

/** Virginia's list pages as a source of campaign websites. */
export const vaLinks: LinkSource = {
  source: VA_SOURCE_ID,
  state: VA_STATE,
  sourceKind: 'state_list',
  parseLinks: parseVaLinks,
};
