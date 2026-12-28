import type { OfficeSummary } from '../schemas/civic.ts';

/**
 * Where a party seat is filled with no one filing for it: at a caucus or at a meeting of the party.
 * No election day and no deadline is looked for of such a seat. Null for every other office, and of
 * an answer that does not send how the seat is filled.
 */
export function filledAt(
  office: Partial<Pick<OfficeSummary, 'partySelection'>>,
): 'caucus' | 'party_meeting' | null {
  const { partySelection } = office;
  return partySelection === 'caucus' || partySelection === 'party_meeting' ? partySelection : null;
}
