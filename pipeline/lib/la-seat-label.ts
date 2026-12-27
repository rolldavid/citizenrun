// Shared canonical seat-label normalization for Louisiana justices of the peace, constables,
// city courts, parish/juvenile/family courts, and port commissions. Used across the state
// template, the elected-officials register (`la-officials.ts`), ballot results (`la.ts`,
// `contest-maps/la.ts`), contest inventory (`resolve.ts`), and filing adapters (`la-sos`,
// `la-parish`) so register and ballot rows always resolve to one shared seat key.

/** Upper bound for valid four-year Louisiana local office term ends (held when exceeded). */
export const LA_FOUR_YEAR_TERM_END_MAX = '2031-01-15';

const SEAT_COUNT_NOTE_RE =
  /\s*\(\s*(?:\d{1,2}\s+to\s+be\s+elected|(?:vote\s+for|elect)\s+\d{1,2})\s*\)/giu;

const CLOSED_PRIMARY_PARTY_TAIL_RE =
  /(?:^|\s*-\s*|\s+)(?:Democratic|Republican|Libertarian|Green|Independent|No\s+Party)\s+Party$/iu;

const ORDINAL_WORDS: Readonly<Record<string, string>> = {
  first: '1',
  second: '2',
  third: '3',
  fourth: '4',
  fifth: '5',
  sixth: '6',
  seventh: '7',
  eighth: '8',
  ninth: '9',
  tenth: '10',
  eleventh: '11',
  twelfth: '12',
};

function collapseSpaces(raw: string): string {
  return raw.replace(/\s+/gu, ' ').trim();
}

/** Strips `(N to be elected)` / `(vote for N)` seat-count notes and collapses whitespace. */
export function stripLaSeatCountNote(raw: string): string {
  return collapseSpaces(raw.replace(SEAT_COUNT_NOTE_RE, ' '));
}

/** Strips trailing closed-primary party labels (` - Democratic Party`, ` - Republican Party`). */
export function stripLaClosedPrimaryParty(raw: string): string {
  return collapseSpaces(raw.replace(CLOSED_PRIMARY_PARTY_TAIL_RE, ''));
}

function ordinalToNumber(token: string): string | null {
  const num = /^0*(\d{1,2})(?:st|nd|rd|th)?$/iu.exec(token.trim());
  if (num?.[1] !== undefined) return String(Number(num[1]));
  return ORDINAL_WORDS[token.trim().toLowerCase()] ?? null;
}

function normalizeDistrictToken(token: string): string {
  const trimmed = token.trim();
  const digits = /^0*(\d{1,3})$/u.exec(trimmed);
  if (digits?.[1] !== undefined) return String(Number(digits[1]));
  const numAlpha = /^0*(\d{1,3})([a-z])$/iu.exec(trimmed);
  if (numAlpha?.[1] !== undefined && numAlpha[2] !== undefined) {
    return `${String(Number(numAlpha[1]))}${numAlpha[2].toUpperCase()}`;
  }
  if (/^[a-z]$/iu.test(trimmed)) return trimmed.toUpperCase();
  return trimmed;
}

function titleCaseWords(raw: string): string {
  return raw
    .split(/\s+/u)
    .filter(Boolean)
    .map((word) => {
      if (/^\d+[a-z]?$/iu.test(word)) return normalizeDistrictToken(word);
      return `${word.slice(0, 1).toUpperCase()}${word.slice(1).toLowerCase()}`;
    })
    .join(' ');
}

/**
 * Normalizes a Louisiana justice-of-the-peace or constable ward/district/court label from either
 * the Secretary of State elected-officials register or election results/filing qualifiers into
 * one shared canonical seat label (or `null` for Parishwide / empty).
 *
 * Examples:
 * - `"Justice of the Peace Ward 2"` -> `"Ward 2"`
 * - `"Justice of the Peace & Constable District 1"` -> `"District 1"`
 * - `"1st Justice Court"` / `"1st Justice of the Peace Court"` -> `"District 1"`
 * - `"1st Justice of the Peace Ward"` -> `"Ward 1"`
 * - `"JOP Ward 2, District 1"` / `"Justice of the Peace Ward 2, Dist. 1"` -> `"Ward 2, District 1"`
 * - `"Justice of the Peace Ward 2, Vivian Dist."` -> `"Ward 2, Vivian District"`
 * - `"JOP Ward 3, Mooringsport D."` -> `"Ward 3, Mooringsport District"`
 * - `"Justice of the Peace Ward 7, 2nd Just. Crt."` -> `"Ward 7, District 2"`
 * - `"Justice of the Peace Districts 1 & 3"` -> `"Districts 1 and 3"`
 * - `"Justice of the Peace Wards 6 & 7"` -> `"Wards 6 and 7"`
 * - `"Justice of the Peace District 3 (2 to be elected)"` -> `"District 3"`
 * - `"Justice of the Peace Parishwide"` -> `null`
 */
export function normalizeLaJusticeSeatLabel(raw: string): string | null {
  let s = stripLaClosedPrimaryParty(stripLaSeatCountNote(raw));
  if (s === '') return null;

  // Orleans city court constables: "1st City Court, City of New Orleans" -> "1st City Court".
  const cityCourt = /^(\d{1,2}(?:st|nd|rd|th))\s+City\s+Court(?:\b.*)?$/iu.exec(s);
  if (cityCourt?.[1] !== undefined) {
    return `${cityCourt[1].toLowerCase()} City Court`;
  }

  // Strip leading role prefixes without disturbing ordinal-led labels like "1st Justice Court"
  // or "1st Justice of the Peace Ward".
  s = collapseSpaces(
    s
      .replace(
        /^Justice(?:\(s\)|s)?\s+of\s+the\s+Peace\s*(?:&|and)\s*Constable(?:\(s\)|s)?\s+/iu,
        '',
      )
      .replace(/^Justice(?:\(s\)|s)?\s+of\s+the\s+Peace\s+/iu, '')
      .replace(/^(?:J\.?\s*O\.?\s*P\.?|J\.?\s*P\.?)\s+/iu, ''),
  );
  if (s === '' || /^parish[- ]?wide$/iu.test(s) || /^at[- ]?large$/iu.test(s)) {
    return null;
  }

  // Ordinal-led justice court / justice of the peace court / justice of the peace ward.
  const ordWard =
    /^(\d{1,2}(?:st|nd|rd|th)|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth)\s+(?:Justice(?:\s+of\s+the\s+Peace)?\s+)?Ward$/iu.exec(
      s,
    );
  if (ordWard?.[1] !== undefined) {
    const n = ordinalToNumber(ordWard[1]);
    if (n !== null) return `Ward ${n}`;
  }
  const ordCourt =
    /^(\d{1,2}(?:st|nd|rd|th)|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth)\s+Justice(?:\s+of\s+the\s+Peace)?\s+Court$/iu.exec(
      s,
    );
  if (ordCourt?.[1] !== undefined) {
    const n = ordinalToNumber(ordCourt[1]);
    if (n !== null) return `District ${n}`;
  }
  const ordDist =
    /^(\d{1,2}(?:st|nd|rd|th)|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth)\s+(?:Justice(?:\s+of\s+the\s+Peace)?\s+)?Dist(?:rict|\.)?$/iu.exec(
      s,
    );
  if (ordDist?.[1] !== undefined) {
    const n = ordinalToNumber(ordDist[1]);
    if (n !== null) return `District ${n}`;
  }

  // Compound Ward + ordinal Justice Court (Rapides): "Ward 7, 2nd Just. Crt." -> "Ward 7, District 2".
  const wardJustCourt =
    /^Ward\s+([0-9a-z]+)\s*,?\s*(\d{1,2}(?:st|nd|rd|th)|first|second|third|fourth|fifth|sixth|seventh|eighth)\s+Just(?:ice|\.)?\s*(?:Court|Crt\.?)$/iu.exec(
      s,
    );
  if (wardJustCourt?.[1] !== undefined && wardJustCourt[2] !== undefined) {
    const n = ordinalToNumber(wardJustCourt[2]);
    if (n !== null) return `Ward ${normalizeDistrictToken(wardJustCourt[1])}, District ${n}`;
  }

  // Compound Ward + numbered District (East Baton Rouge): "Ward 2, Dist. 1" -> "Ward 2, District 1".
  const wardDist = /^Ward\s+([0-9a-z]+)\s*,?\s*(?:District|Dist\.?|D\.?)\s+([0-9a-z]+)$/iu.exec(s);
  if (wardDist?.[1] !== undefined && wardDist[2] !== undefined) {
    return `Ward ${normalizeDistrictToken(wardDist[1])}, District ${normalizeDistrictToken(wardDist[2])}`;
  }

  // Compound Ward + named District (Caddo): "Ward 2, Vivian Dist." / "Ward 3, Mooringsport D.".
  const wardNamedDist =
    /^Ward\s+([0-9a-z]+)\s*,\s*([a-z][a-z .'-]+?)\s+(?:District|Dist\.?|D\.?)$/iu.exec(s);
  if (wardNamedDist?.[1] !== undefined && wardNamedDist[2] !== undefined) {
    return `Ward ${normalizeDistrictToken(wardNamedDist[1])}, ${titleCaseWords(wardNamedDist[2])} District`;
  }

  // Combined multi-number wards or districts (Madison, Richland): "Districts 1 & 3", "Districts 4, 5 & 6", "Wards 6 & 7".
  const multi = /^(Districts|Wards)\s+(\d{1,2}(?:\s*,\s*\d{1,2})*\s*(?:&|and)\s*\d{1,2})$/iu.exec(
    s,
  );
  if (multi?.[1] !== undefined && multi[2] !== undefined) {
    const kind = multi[1].toLowerCase() === 'wards' ? 'Wards' : 'Districts';
    const parts = multi[2]
      .split(/\s*(?:,|&|\band\b)\s*/iu)
      .map((part) => part.trim())
      .filter(Boolean)
      .map(normalizeDistrictToken);
    if (parts.length >= 2) {
      const head = parts.slice(0, -1).join(', ');
      const tail = parts.at(-1) ?? '';
      return `${kind} ${head} and ${tail}`;
    }
  }

  // Simple Ward / District / Subdistrict: "Ward 2", "District 5A", "Ward A", "Dist. 3".
  const simple =
    /^(Ward|District|Dist\.?|Subdistrict|Subd\.?)\s+(?:(?:No\.?|#)\s*)?([0-9a-z]+(?:-[0-9a-z]+)?)$/iu.exec(
      s,
    );
  if (simple?.[1] !== undefined && simple[2] !== undefined) {
    const rawKind = simple[1].replace(/\.$/u, '').toLowerCase();
    const kind =
      rawKind === 'ward' ? 'Ward' : rawKind.startsWith('subd') ? 'Subdistrict' : 'District';
    return `${kind} ${normalizeDistrictToken(simple[2])}`;
  }

  return null;
}

/**
 * Normalizes a Louisiana city/parish/juvenile/family court division or election section label
 * into a concise canonical label shared between register and template offices.
 */
export function normalizeLaCourtSeatLabel(raw: string): string | null {
  const s = stripLaClosedPrimaryParty(stripLaSeatCountNote(raw));
  if (s === '') return null;

  // "Elec. Dist. 1, Div. A, City of Shreveport" -> "Election District 1, Division A"
  const elecDistDiv =
    /^(?:Elec(?:tion)?\.?\s+Dist(?:rict)?\.?)\s+(\d+)\s*,\s*Div(?:ision|\.)?\s+([A-Z0-9]+)(?:,\s*(?:City|Town|Village)\s+of\s+.+)?$/iu.exec(
      s,
    );
  if (elecDistDiv?.[1] !== undefined && elecDistDiv[2] !== undefined) {
    return `Election District ${String(Number(elecDistDiv[1]))}, Division ${elecDistDiv[2].toUpperCase()}`;
  }

  // "Election Section 1, Division B" (EBR Family Court) — match before bare "El. Sect. 1B"
  const sectDiv =
    /^(?:El(?:ec(?:tion)?)?\.?\s+Sect(?:ion)?\.?)\s+(\d+)\s*,\s*Div(?:ision|\.)?\s+([A-Z0-9]+)$/iu.exec(
      s,
    );
  if (sectDiv?.[1] !== undefined && sectDiv[2] !== undefined) {
    return `Election Section ${String(Number(sectDiv[1]))}, Division ${sectDiv[2].toUpperCase()}`;
  }

  // "City Court, El. Sect. 1B, Baton Rouge" -> "Election Section 1B"
  const elSect =
    /^(?:City\s+Court,\s*)?(?:El(?:ec(?:tion)?)?\.?\s+Sect(?:ion)?\.?)\s+([0-9]+[A-Z]?)(?:,\s*(?:(?:City|Town|Village)\s+of\s+)?.+)?$/iu.exec(
      s,
    );
  if (elSect?.[1] !== undefined) {
    return `Election Section ${elSect[1].toUpperCase()}`;
  }

  // "City Court, Division C, City of Baton Rouge" -> "Division C"
  const cityDiv =
    /^(?:City\s+Court,\s*)?Div(?:ision|\.)?\s+([A-Z0-9]+)(?:,\s*(?:City|Town|Village)\s+of\s+.+)?$/iu.exec(
      s,
    );
  if (cityDiv?.[1] !== undefined) {
    return `Division ${cityDiv[1].toUpperCase()}`;
  }

  // "Juvenile Court, Elec. Sect. 1C" -> "Election Section 1C"
  const juvElSect =
    /^Juvenile\s+Court,\s*(?:El(?:ec(?:tion)?)?\.?\s+Sect(?:ion)?\.?)\s+([0-9]+[A-Z]?)$/iu.exec(s);
  if (juvElSect?.[1] !== undefined) {
    return `Election Section ${juvElSect[1].toUpperCase()}`;
  }

  // "Juvenile Court, Section A" -> "Section A"
  const juvSect = /^Juvenile\s+Court,\s*Sect(?:ion|\.)?\s+([A-Z0-9]+)$/iu.exec(s);
  if (juvSect?.[1] !== undefined) {
    return `Section ${juvSect[1].toUpperCase()}`;
  }

  // "1st Parish Court, Division A" -> "Division A"
  const parishCourtDiv = /^(?:1st|2nd)\s+Parish\s+Court,\s*Div(?:ision|\.)?\s+([A-Z0-9]+)$/iu.exec(
    s,
  );
  if (parishCourtDiv?.[1] !== undefined) {
    return `Division ${parishCourtDiv[1].toUpperCase()}`;
  }

  // "1st City Court, Sect. A, City of New Orleans" -> "Section A"
  const firstCitySect =
    /^1st\s+City\s+Court,\s*Sect(?:ion|\.)?\s+([A-Z0-9]+)(?:,\s*City\s+of\s+New\s+Orleans)?$/iu.exec(
      s,
    );
  if (firstCitySect?.[1] !== undefined) {
    return `Section ${firstCitySect[1].toUpperCase()}`;
  }

  // "Municipal and Traffic Court Division A" -> "Division A"
  const muniTrafficDiv =
    /^Municipal\s+and\s+Traffic\s+Court,?\s*Div(?:ision|\.)?\s+([A-Z0-9]+)$/iu.exec(s);
  if (muniTrafficDiv?.[1] !== undefined) {
    return `Division ${muniTrafficDiv[1].toUpperCase()}`;
  }

  // "Greater Lafourche Port Commission, Div. A" -> "Division A"
  const portDiv =
    /^Greater\s+Lafourche\s+Port\s+Commission,\s*Div(?:ision|\.)?\s+([A-Z0-9]+)$/iu.exec(s);
  if (portDiv?.[1] !== undefined) {
    return `Division ${portDiv[1].toUpperCase()}`;
  }

  return null;
}
