// L-money-limit: the legal limit beside a committee's own contribution to a campaign.
import { INDIVIDUAL_LIMIT_CENTS_BY_CYCLE, MULTICANDIDATE_LIMIT_CENTS } from './constants.ts';

export { MULTICANDIDATE_LIMIT_CENTS };

export type LimitLine = {
  template: 'money.limit_multicandidate' | 'money.limit_other';
  values: { committee: string; limitCents: number };
};

/** The limit line beside a direct row, or null. Never a median and never a count. */
export function limitLine(
  r: { channel: string; recipientKind: string; cycle: number; committeeName: string },
  isMulticandidate: boolean | null,
): LimitLine | null {
  if (r.channel !== 'direct' || r.recipientKind !== 'campaign' || isMulticandidate === null) {
    return null;
  }
  if (isMulticandidate) {
    return {
      template: 'money.limit_multicandidate',
      values: { committee: r.committeeName, limitCents: MULTICANDIDATE_LIMIT_CENTS },
    };
  }
  const limitCents = INDIVIDUAL_LIMIT_CENTS_BY_CYCLE[r.cycle];
  if (limitCents === undefined) {
    return null;
  }
  return { template: 'money.limit_other', values: { committee: r.committeeName, limitCents } };
}

/** Whether a committee is multicandidate, from its FEC committee type. */
export function isMulticandidate(fecCommitteeType: string | null): boolean | null {
  if (fecCommitteeType === 'Q' || fecCommitteeType === 'W') {
    return true;
  }
  if (fecCommitteeType === 'N' || fecCommitteeType === 'V') {
    return false;
  }
  return null;
}
