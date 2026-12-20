// Section 162.013 describes ordinary school board service. An urban district's
// secretary and treasurer can be paid separately under sections 162.521 and 162.551.
export const MO_BOARD_SERVICE = 'https://revisor.mo.gov/main/OneSection.aspx?section=162.013';

export function ordinaryBoardTitle(title: string): boolean {
  return (
    !/\b(?:secretary|treasurer|clerk|superintendent)\b/i.test(title) &&
    / Board of Education(?: \(At Large\)| Subdistrict [1-5])?$/.test(title)
  );
}
