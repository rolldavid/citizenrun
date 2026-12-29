// Only verified section pages. Some chapters insert a Roman-numbered subchapter.
// The Legislature's document links redirect, which is insufficient for a direct quote check.
const sectionPages = new Map([
  ['5.02', '5/i/02'],
  ['8.05', '8/05'],
  ['8.10', '8/10'],
  ['8.15', '8/15'],
  ['8.20', '8/20'],
  ['8.21', '8/21'],
  ['8.30', '8/30'],
  ['59.10', '59/iii/10'],
  ['60.21', '60/iv/21'],
  ['60.30', '60/v/30'],
  ['61.19', '61/19'],
  ['61.20', '61/20'],
  ['120.06', '120/i/06'],
]);

export function statutePage(
  section: string,
  original = `https://docs.legis.wisconsin.gov/document/statutes/${section}`,
): string {
  const path = sectionPages.get(section);
  return path === undefined
    ? original
    : `https://docs.legis.wisconsin.gov/statutes/statutes/${path}`;
}
