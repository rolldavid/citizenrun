/** A numbered body's own numbered district: "Public Utility District 1 District 2". */
const NUMBER_THEN_DISTRICT = /(\d) (?=District \d+(?:,|$))/u;

/** A district's name as the app draws it: the body's number and the district's are told apart. */
export function districtTitle(name: string): string {
  return name.replace(NUMBER_THEN_DISTRICT, '$1, ');
}
