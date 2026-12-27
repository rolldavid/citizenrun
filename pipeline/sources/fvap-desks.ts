// Which desk of the voting assistance directory may stand for an election office. The directory lists
// where a voter abroad writes to, which is not always the office that takes a candidate's papers: the
// desk's own name says what it does.

type NamedDesk = { readonly state: string; readonly office_name: string };

export type DeskRefusal = 'registration_desk' | 'other_desk';

/** A desk whose name says no more than that it registers voters or serves those who vote early. */
export function onlyRegistersVoters(name: string): boolean {
  const does = name
    .toLowerCase()
    // The manager of absentee ballots and the clerk of early voting run no candidate's filing.
    .replace(/\babsentee elections?\b/g, 'absentee')
    .replace(/\bearly voting clerk\b/g, 'early voting');
  return (
    /registra|registration|\bvoters?\b|\babsentee\b|\bearly voting\b|\brecorder\b/.test(does) &&
    !/\belections?\b|\bclerk\b|\bprobate\b/.test(does)
  );
}

/**
 * The desk that a filing rule itself names, where the directory's names alone would mislead: there no
 * other desk is taken. A registrar is one only where the rule says so.
 */
const DESK_OF_RULE: Readonly<Record<string, RegExp>> = {
  // Code of Ala. 17-9-3(a)(3): the judge of probate, not the clerk of the circuit court.
  AL: /\bprobate\b/i,
  // Elec. Code 320(b): the elections official is "a county clerk, city clerk, registrar of voters, or
  // elections supervisor having jurisdiction over elections within any county". The text as the
  // Secretary of State prints it:
  // https://elections.cdn.sos.ca.gov/elections-officers-digest/elections-officers-digest-2026.pdf
  CA: /\bregistrar of voters\b|\bclerk\b|\belections?\b/i,
  // R.S. 18:462: the clerk of court, not the registrar of voters.
  LA: /\bclerk of court\b/i,
  // Miss. Code 23-15-299(2) and 23-15-359(4): county candidates file with the circuit clerk, and
  // 23-15-223(1): "The county registrar shall be the clerk of the circuit court".
  // https://billstatus.ls.state.ms.us/documents/2025/html/HB/0200-0299/HB0293SG.htm
  // https://billstatus.ls.state.ms.us/documents/2017/html/HB/0400-0499/HB0467SG.htm
  MS: /\bregistrar\b|\bcircuit clerk\b/i,
  // N.J.S.A. 19:13-3, 19:60-7: the county clerk, not the board of elections.
  NJ: /\bcounty clerk\b/i,
  // NRS 244.164(2): the registrar of voters has the powers of the county clerk over elections.
  // https://www.leg.state.nv.us/nrs/nrs-244.html
  NV: /\bregistrar of voters\b|\bclerk\b/i,
  // S.C. Code 7-11-15(A)(3): the county board of voter registration and elections.
  SC: /\bboard of voter registration\b/i,
  // Code of Virginia 24.2-505(C): the general registrar of the county or city.
  VA: /\bgeneral registrar\b/i,
};

/** Why a desk may not stand for an election office; null where it may. */
export function deskRefusal(desk: NamedDesk): DeskRefusal | null {
  const rule = DESK_OF_RULE[desk.state];
  if (rule === undefined ? !onlyRegistersVoters(desk.office_name) : rule.test(desk.office_name)) {
    return null;
  }
  return onlyRegistersVoters(desk.office_name) ? 'registration_desk' : 'other_desk';
}
