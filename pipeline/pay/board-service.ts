// Ordinary membership can have different compensation from officer duties.
// RSMo 162.521 and 162.551 address secretary and treasurer roles separately,
// as does MCL 389.112. Never infer a rate from an expense reimbursement.
export const MO_BOARD_SERVICE = 'https://revisor.mo.gov/main/OneSection.aspx?section=162.013';
export const MI_BOARD_SERVICE = 'https://www.legislature.mi.gov/documents/mcl/pdf/mcl-389-112.pdf';

export function membershipOnly(url: string | null | undefined): boolean {
  return url === MO_BOARD_SERVICE || url === MI_BOARD_SERVICE;
}

export function ordinaryBoardService(
  url: string,
  state: string,
  title: string,
  today: string,
): boolean {
  if (/\b(?:secretary|treasurer|clerk|superintendent)\b/i.test(title)) return false;
  if (url === MO_BOARD_SERVICE) {
    return (
      state === 'MO' &&
      today >= '1977-08-28' &&
      / Board of Education(?: \(At Large\)| Subdistrict [1-5])?$/.test(title)
    );
  }
  return (
    url === MI_BOARD_SERVICE &&
    state === 'MI' &&
    today >= '1966-10-01' &&
    / Board of Trustees(?:, Trustee District [1-9])?$/.test(title)
  );
}
