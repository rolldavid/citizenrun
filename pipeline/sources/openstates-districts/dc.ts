// The District of Columbia's Open States district labels to TIGER GEOIDs (D-313). The Council is
// one chamber: eight members are elected one from each ward, labelled `Ward 1` to `Ward 8`, and
// each ward is the TIGER SLDU district of the same name (`tiger:sldu:11001`, "Ward 1"). The
// Chairman and the four at-large members carry the labels `Chairman` and `At-Large`; their
// offices are statewide entries of the template, so those labels map to no district and stay
// unmapped. The District has no lower chamber.

/** Ward label to SLDU GEOID, one row per TIGER SLDU district of the District (8). */
export const DC_WARD_GEOIDS: Readonly<Record<string, string>> = Object.freeze({
  'Ward 1': '11001',
  'Ward 2': '11002',
  'Ward 3': '11003',
  'Ward 4': '11004',
  'Ward 5': '11005',
  'Ward 6': '11006',
  'Ward 7': '11007',
  'Ward 8': '11008',
});

/**
 * The SLDU GEOID of a District ward label of the Council (`upper`, or the file's own
 * `legislature`), or null for any other label or chamber, the at-large and Chairman labels
 * included.
 */
export function toGeoid(chamber: string, label: string): string | null {
  if (chamber !== 'upper' && chamber !== 'legislature') {
    return null;
  }
  const code = label.trim();
  return Object.hasOwn(DC_WARD_GEOIDS, code) ? (DC_WARD_GEOIDS[code] ?? null) : null;
}
