import type { Citation, TrackOut } from '../../types.ts';

const sourceUrl = 'https://revisor.mo.gov/main/OneSection.aspx?section=115.357';

// This is a conditional alternative, never an ordinary filing signature count.
// The vote base and qualifying election differ from §115.321.4's voter count.
export const OTHER_WAIVER: TrackOut['alternatives'][number] = {
  kind: 'petition_in_lieu_of_fee',
  signatures: {
    value: { kind: 'percent_of_votes', percent: 1, base: 'last_same_office' },
    citation: {
      citation: 'RSMo 115.357.3',
      sourceUrl,
      quote:
        'If the person filing a declaration of indigence is to be a candidate for any other office, the petition shall be signed by the number of registered voters in the district or political subdivision which is equal to at least one percent of the total number of votes cast for the office at the last election in which a candidate ran for the office.',
      validFrom: '2020-08-28',
      validTo: null,
    },
  },
};

// The usual primary fee remains due unless the candidate qualifies. Cite the
// condition and formula on a visible step even when collect_signatures is hidden.
export function waiverNotice(scope: 'statewide' | 'other' | 'committee'): Citation {
  const section = scope === 'committee' ? 'RSMo 115.611.3 and 115.357.3' : 'RSMo 115.357.3';
  const threshold =
    scope === 'statewide'
      ? 'Signatures from registered voters in the state must equal at least 0.5%'
      : 'Signatures from registered voters in the district or political subdivision must equal at least 1%';
  return {
    citation: `${section} for a waiver — ${threshold} of votes cast for the office at the last election in which a candidate ran for it.`,
    sourceUrl,
    quote:
      'Any person who cannot pay the fee required to file as a candidate may have the fee waived by filing a declaration of inability to pay and a petition with his declaration of candidacy.',
    validFrom: '2020-08-28',
    validTo: null,
  };
}
