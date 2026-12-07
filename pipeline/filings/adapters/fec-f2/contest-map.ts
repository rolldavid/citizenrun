// The Form 2's contest: its office code, office state and district, placed by the FEC adapter's
// contest map (PIPE-adapter-fec) so a Form 2 and the candidate master give the same office hint
// and election for the same codes.
import { candidateFacts } from '../fec/candidate-master.ts';
import type { CandidateFacts } from '../fec/candidate-master.ts';
import type { F2Record } from './f2-line.ts';

/** A House or Senate Form 2's office codes, or null for any other office (presidential) or a malformed code. */
export function f2Office(
  record: F2Record,
): { readonly kind: 'H' | 'S'; readonly state: string; readonly district: string } | null {
  const kind = record.office;
  if ((kind !== 'H' && kind !== 'S') || record.candidateId.charAt(0) !== kind) {
    return null;
  }
  if (!/^[A-Z]{2}$/u.test(record.state)) {
    return null;
  }
  return { kind, state: record.state, district: record.district };
}

/** What the Form 2 says of the contest, for the agreement with the candidate master (R2). */
export function f2Facts(record: F2Record): CandidateFacts | null {
  const office = f2Office(record);
  return office === null ? null : candidateFacts({ ...office, partyCode: record.partyCode });
}
