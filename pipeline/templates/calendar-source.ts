// Restrict calendar checks to reviewed, direct documents on the existing publisher.
// An alias selects a request target. Updating any value still needs the same citation,
// matching text and a successful check of the target.
import { directArkansasAct } from '../crawlers/act-margins.ts';

export const nyPdfPrefix = 'https://legislation.nysenate.gov/pdf/laws/';
const publicPage =
  /^https:\/\/www\.nysenate\.gov\/legislation\/laws\/(ELN|TWN)\/(\d+[A-Z]?(?:-[0-9A-Z]+)*)$/u;
export function calendarSource(state: string, url: string): string {
  if (state === 'AR') return directArkansasAct(url);
  if (state !== 'NY') return url;
  const m = publicPage.exec(url);
  return m?.[1] && m[2] ? nyPdfPrefix + m[1] + m[2] + '/' : url;
}
