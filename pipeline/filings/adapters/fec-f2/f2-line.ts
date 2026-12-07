// The F2 line of a posted Statement of Candidacy (`.fec`, format 8.1 to 8.5; PIPE-fec-reader rules
// 1 and 2). The field positions come from the fecfile mapping for the filing's version, by name:
// only the candidate's id, name parts, party, office, office state, district, election year and the
// signature date are read. The candidate's and the committees' street, city, state and zip fields
// are never read into a variable (D-084). The mapping names `candidate_state` twice; the office
// state is the one after `candidate_office`, the other is the mailing address's.
import type { FecMapping } from '../../../sources/fec-raw/mapping.ts';
import { fieldsFor } from '../../../sources/fec-raw/mapping.ts';
import { parseHdr } from '../../../sources/fec-raw/header.ts';
import { splitFields, splitLines } from '../../../sources/fec-raw/lines.ts';

/** The kept fields of one Form 2. */
export type F2Record = {
  readonly formType: string;
  readonly candidateId: string;
  readonly lastName: string | null;
  readonly firstName: string | null;
  readonly middleName: string | null;
  readonly suffix: string | null;
  readonly partyCode: string;
  readonly office: string;
  readonly state: string;
  readonly district: string;
  readonly electionYear: number | null;
  readonly dateSigned: string | null;
};

export type F2LineError = {
  readonly error: 'version_unsupported' | 'malformed_line' | 'no_f2_line';
};

const F2_RECORD = /^F2[NA]?$/u;
const YYYYMMDD = /^(\d{4})(\d{2})(\d{2})$/u;

function isoDate(raw: string): string | null {
  const match = YYYYMMDD.exec(raw.trim());
  if (match === null) {
    return null;
  }
  const iso = `${match[1] ?? ''}-${match[2] ?? ''}-${match[3] ?? ''}`;
  const date = new Date(`${iso}T00:00:00.000Z`);
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== iso ? null : iso;
}

function textOrNull(raw: string | undefined): string | null {
  const value = (raw ?? '').trim();
  return value === '' ? null : value;
}

/** Pure: the F2 record of a posted filing's bytes, or why there is none. */
export function readF2Line(bytes: Uint8Array, mapping: FecMapping): F2Record | F2LineError {
  const lines = splitLines(bytes);
  const [hdrLine] = lines;
  if (hdrLine === undefined) {
    return { error: 'malformed_line' };
  }
  const hdr = parseHdr(splitFields(hdrLine.text), mapping);
  if ('error' in hdr) {
    return hdr;
  }
  for (const line of lines.slice(1)) {
    const fields = splitFields(line.text);
    const code = (fields[0] ?? '').trim().toUpperCase();
    if (!F2_RECORD.test(code)) {
      continue;
    }
    const names = fieldsFor(mapping, code, hdr.version);
    if (names === null) {
      return { error: 'version_unsupported' };
    }
    const officeAt = names.indexOf('candidate_office');
    const positions = {
      id: names.indexOf('candidate_id_number'),
      last: names.indexOf('candidate_last_name'),
      first: names.indexOf('candidate_first_name'),
      middle: names.indexOf('candidate_middle_name'),
      suffix: names.indexOf('candidate_suffix'),
      party: names.indexOf('candidate_party_code'),
      office: officeAt,
      state: officeAt < 0 ? -1 : names.indexOf('candidate_state', officeAt),
      district: names.indexOf('candidate_district'),
      year: names.indexOf('election_year'),
      signed: names.indexOf('date_signed'),
    };
    if (Object.values(positions).some((at) => at < 0) || fields.length < names.length) {
      return { error: 'malformed_line' };
    }
    const at = (index: number): string => (fields[index] ?? '').trim();
    const year = at(positions.year);
    return {
      formType: code,
      candidateId: at(positions.id),
      lastName: textOrNull(fields[positions.last]),
      firstName: textOrNull(fields[positions.first]),
      middleName: textOrNull(fields[positions.middle]),
      suffix: textOrNull(fields[positions.suffix]),
      partyCode: at(positions.party),
      office: at(positions.office).toUpperCase(),
      state: at(positions.state).toUpperCase(),
      district: at(positions.district),
      electionYear: /^\d{4}$/u.test(year) ? Number(year) : null,
      dateSigned: isoDate(at(positions.signed)),
    };
  }
  return { error: 'no_f2_line' };
}
