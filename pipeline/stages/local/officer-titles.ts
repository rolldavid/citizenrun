// Canonical single-seat county office titles for statewide elected-officer directories
// registered in `s09-local.ts` whose titles map 1-to-1 to expanded county offices.

function countyPrefix(unitName: string): string | null {
  const trimmed = unitName.trim().replace(/\s+/gu, ' ');
  if (trimmed === '') return null;
  return /\s+County$/iu.test(trimmed) ? trimmed : `${trimmed} County`;
}

const NJ_COANJ_TITLES: Readonly<Record<string, string>> = Object.freeze({
  Sheriff: 'Sheriff',
  Surrogate: 'Surrogate',
  'Register of Deeds and Mortgages': 'Registrar of Deeds',
});

/** Maps a New Jersey COANJ officer row to its canonical county office title. */
export function njCoanjOfficerTitle(unitName: string, role: string): string | null {
  const suffix = NJ_COANJ_TITLES[role];
  const county = countyPrefix(unitName);
  return suffix !== undefined && county !== null ? `${county} ${suffix}` : null;
}

/** Maps a Kansas KRODA Register of Deeds row to its canonical county office title. */
export function ksKrodaRegisterTitle(unitName: string, role: string): string | null {
  const county = countyPrefix(unitName);
  return role === 'Register of Deeds' && county !== null ? `${county} Register of Deeds` : null;
}

/** Maps an Indiana IRA County Recorder row to its canonical county office title. */
export function inIraRecorderTitle(unitName: string, role: string): string | null {
  const county = countyPrefix(unitName);
  return (role === 'County Recorder' || role === 'Recorder') && county !== null
    ? `${county} Recorder`
    : null;
}

/** Maps a Mississippi MSCHCA Chancery Clerk row to its canonical county office title. */
export function msMschcaClerkTitle(unitName: string, role: string): string | null {
  const county = countyPrefix(unitName);
  return role === 'Chancery Clerk' && county !== null ? `${county} Chancery Clerk` : null;
}

/** Maps a Nebraska NECAA County Attorney row to its canonical county office title. */
export function neNecaaAttorneyTitle(unitName: string, role: string): string | null {
  const county = countyPrefix(unitName);
  return role === 'County Attorney' && county !== null ? `${county} Attorney` : null;
}

/** Maps a Nebraska NSA County Sheriff row to its canonical county office title. */
export function neNsaSheriffTitle(unitName: string, role: string): string | null {
  const county = countyPrefix(unitName);
  return (role === 'Sheriff' || role === 'County Sheriff') && county !== null
    ? `${county} Sheriff`
    : null;
}

/** Anchor counties hosting each Maine statutory Prosecutorial District office (30-A M.R.S. § 254). */
const ME_PROSECUTORIAL_ANCHOR_COUNTY: Readonly<Record<string, number>> = Object.freeze({
  'York County': 1,
  'Cumberland County': 2,
  'Oxford County': 3,
  'Kennebec County': 4,
  'Penobscot County': 5,
  'Sagadahoc County': 6,
  'Hancock County': 7,
  'Aroostook County': 8,
});

/**
 * Maps a Maine MCCA non-commissioner county officer row to its canonical county office title.
 * County Commissioners resolve through `directoryRole` + `placeMember`, while District Attorneys
 * resolve strictly on each prosecutorial district's modeled anchor county.
 */
export function meMccaOfficerTitle(
  unitName: string,
  role: string,
  seat: string | null,
): string | null {
  const county = countyPrefix(unitName);
  if (county === null) return null;
  if (role === 'Sheriff' && seat === null) return `${county} Sheriff`;
  if (role === 'County Treasurer' && seat === null) return `${county} Treasurer`;
  if (role === 'Register of Probate' && seat === null) return `${county} Register of Probate`;
  if (role === 'Judge of Probate' && seat === null) return `${county} Judge of Probate`;
  if (role === 'District Attorney' && seat === null) {
    const districtNum = ME_PROSECUTORIAL_ANCHOR_COUNTY[county];
    return districtNum !== undefined
      ? `District Attorney, Prosecutorial District ${String(districtNum)}`
      : null;
  }
  if (role === 'Register of Deeds') {
    if (seat === null) return `${county} Register of Deeds`;
    if (seat === 'North') return `${county} Register of Deeds, Northern District`;
    if (seat === 'South') return `${county} Register of Deeds, Southern District`;
  }
  return null;
}
