// Virginia Judicial System, Office of the Executive Secretary. Only the
// clerk and court heading at an identical baseline, never judges or contacts.
import { nameKey } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  readFailure,
  rowCarriesContact,
  type DirectoryRead,
} from './types.ts';
import { pdfItems, type PdfItem } from './va.ts';
export const VA_CIRCUIT = {
  key: 'va-circuit-directory',
  url: 'https://www.vacourts.gov/static/directories/circ.pdf',
};
// Va. Code §§ 17.1-500 and 24.2-217. Include only separately named
// courts, skip combined or shared jurisdictions and ambiguous city names.
// Official heading, jurisdiction, county-equivalent GEOID, independent
// city's place GEOID. No address or courthouse-location matching.
export const vaCircuitUnits: readonly (readonly [string, string, string, string?])[] = [
  ['Accomack', 'Accomack County', '51001'],
  ['Albemarle', 'Albemarle County', '51003'],
  ['Amelia', 'Amelia County', '51007'],
  ['Amherst', 'Amherst County', '51009'],
  ['Appomattox', 'Appomattox County', '51011'],
  ['Augusta', 'Augusta County', '51015'],
  ['Bath', 'Bath County', '51017'],
  ['Bedford', 'Bedford County', '51019'],
  ['Bland', 'Bland County', '51021'],
  ['Botetourt', 'Botetourt County', '51023'],
  ['Brunswick', 'Brunswick County', '51025'],
  ['Buchanan', 'Buchanan County', '51027'],
  ['Buckingham', 'Buckingham County', '51029'],
  ['Campbell', 'Campbell County', '51031'],
  ['Caroline', 'Caroline County', '51033'],
  ['Charles City', 'Charles City County', '51036'],
  ['Charlotte', 'Charlotte County', '51037'],
  ['Chesterfield', 'Chesterfield County', '51041'],
  ['Clarke', 'Clarke County', '51043'],
  ['Craig', 'Craig County', '51045'],
  ['Culpeper', 'Culpeper County', '51047'],
  ['Cumberland', 'Cumberland County', '51049'],
  ['Dickenson', 'Dickenson County', '51051'],
  ['Dinwiddie', 'Dinwiddie County', '51053'],
  ['Essex', 'Essex County', '51057'],
  ['Fauquier', 'Fauquier County', '51061'],
  ['Floyd', 'Floyd County', '51063'],
  ['Fluvanna', 'Fluvanna County', '51065'],
  ['Frederick', 'Frederick County', '51069'],
  ['Giles', 'Giles County', '51071'],
  ['Gloucester', 'Gloucester County', '51073'],
  ['Goochland', 'Goochland County', '51075'],
  ['Greene', 'Greene County', '51079'],
  ['Halifax', 'Halifax County', '51083'],
  ['Hanover', 'Hanover County', '51085'],
  ['Henrico', 'Henrico County', '51087'],
  ['Henry', 'Henry County', '51089'],
  ['Highland', 'Highland County', '51091'],
  ['Isle of Wight', 'Isle of Wight County', '51093'],
  ['King and Queen', 'King and Queen County', '51097'],
  ['King George', 'King George County', '51099'],
  ['King William', 'King William County', '51101'],
  ['Lancaster', 'Lancaster County', '51103'],
  ['Lee', 'Lee County', '51105'],
  // Loudoun held for review after an inconclusive local clerk check.
  ['Louisa', 'Louisa County', '51109'],
  ['Lunenburg', 'Lunenburg County', '51111'],
  ['Madison', 'Madison County', '51113'],
  ['Mathews', 'Mathews County', '51115'],
  ['Mecklenburg', 'Mecklenburg County', '51117'],
  ['Middlesex', 'Middlesex County', '51119'],
  ['Montgomery', 'Montgomery County', '51121'],
  ['Nelson', 'Nelson County', '51125'],
  ['New Kent', 'New Kent County', '51127'],
  ['Northampton', 'Northampton County', '51131'],
  ['Northumberland', 'Northumberland County', '51133'],
  ['Nottoway', 'Nottoway County', '51135'],
  ['Orange', 'Orange County', '51137'],
  ['Page', 'Page County', '51139'],
  ['Patrick', 'Patrick County', '51141'],
  ['Pittsylvania', 'Pittsylvania County', '51143'],
  ['Powhatan', 'Powhatan County', '51145'],
  ['Prince Edward', 'Prince Edward County', '51147'],
  ['Prince George', 'Prince George County', '51149'],
  ['Pulaski', 'Pulaski County', '51155'],
  ['Rappahannock', 'Rappahannock County', '51157'],
  ['Richmond County', 'Richmond County', '51159'],
  ['Roanoke County', 'Roanoke County', '51161'],
  ['Russell', 'Russell County', '51167'],
  ['Scott', 'Scott County', '51169'],
  ['Shenandoah', 'Shenandoah County', '51171'],
  ['Smyth', 'Smyth County', '51173'],
  ['Spotsylvania', 'Spotsylvania County', '51177'],
  ['Stafford', 'Stafford County', '51179'],
  ['Surry', 'Surry County', '51181'],
  ['Sussex', 'Sussex County', '51183'],
  ['Tazewell', 'Tazewell County', '51185'],
  ['Warren', 'Warren County', '51187'],
  ['Washington', 'Washington County', '51191'],
  ['Westmoreland', 'Westmoreland County', '51193'],
  ['Wythe', 'Wythe County', '51197'],
  ['Alexandria', 'Alexandria city', '51510', '5101000'],
  ['Bristol', 'Bristol city', '51520', '5109816'],
  ['Buena Vista', 'Buena Vista city', '51530', '5111032'],
  ['Charlottesville', 'Charlottesville city', '51540', '5114968'],
  ['Chesapeake', 'Chesapeake city', '51550', '5116000'],
  ['Colonial Heights', 'Colonial Heights city', '51570', '5118448'],
  ['Danville', 'Danville city', '51590', '5121344'],
  ['Fredericksburg', 'Fredericksburg city', '51630', '5129744'],
  ['Hampton', 'Hampton city', '51650', '5135000'],
  ['Hopewell', 'Hopewell city', '51670', '5138424'],
  ['Lynchburg', 'Lynchburg city', '51680', '5147672'],
  ['Martinsville', 'Martinsville city', '51690', '5149784'],
  ['Newport News', 'Newport News city', '51700', '5156000'],
  ['Norfolk', 'Norfolk city', '51710', '5157000'],
  ['Petersburg', 'Petersburg city', '51730', '5161832'],
  ['Portsmouth', 'Portsmouth city', '51740', '5164000'],
  ['Radford', 'Radford city', '51750', '5165392'],
  ['Roanoke City', 'Roanoke city', '51770', '5168000'],
  ['Salem', 'Salem city', '51775', '5170000'],
  ['Staunton', 'Staunton city', '51790', '5175216'],
  ['Suffolk', 'Suffolk city', '51800', '5176432'],
  ['Virginia Beach', 'Virginia Beach city', '51810', '5182000'],
  ['Waynesboro', 'Waynesboro city', '51820', '5183680'],
  ['Winchester', 'Winchester city', '51840', '5186720'],
];
const byName = new Map(
  vaCircuitUnits.map(([court, name, fips, place]) => [
    court + ' Circuit Court',
    { name, fips, place },
  ]),
);
export const vaCircuitPeriod = (day: string) => day >= '2026-12-20' && day < '2027-12-01';
const title = 'Circuit Courts Directory';
const office = 'Clerk of the Circuit Court';
const footer = /^(\d{1,2})\/(\d{1,2})\/(20\d{2}) (?:0?[1-9]|1[0-2]):[0-5]\d [AP]M$/u;
const daySchema = z.iso.date();
export function vaCircuitFact(parts: readonly string[], day: string) {
  const [heading, printed, court, line] = parts;
  if (
    parts.length !== 4 ||
    heading !== title ||
    !printed ||
    !court ||
    !line ||
    !vaCircuitPeriod(day)
  )
    return null;
  const date = footer.exec(printed);
  if (!date?.[1] || !date[2] || !date[3]) return null;
  const asOf = [date[3], date[1].padStart(2, '0'), date[2].padStart(2, '0')].join('-');
  if (
    !daySchema.safeParse(asOf).success ||
    asOf > day ||
    !(Date.parse(day) - Date.parse(asOf) <= 7 * 86400000)
  )
    return null;
  const unit = byName.get(court);
  const display = /^Hon\. (.+), Clerk$/u.exec(line)?.[1];
  if (
    !unit ||
    !display ||
    /\b(?:acting|deputy|interim|retired|former|elect|appointed|vacant|chief|county|court|clerk|tbd|pending|vacancy|resigned|unfilled|temporary|suspended)\b/iu.test(
      display,
    )
  )
    return null;
  const holder = holderName(display);
  if (
    !holder?.first ||
    !holder.last ||
    holder.full !== display ||
    !nameKey(holder.first, holder.last)
  )
    return null;
  const row = directoryRow({
    directory: VA_CIRCUIT.key,
    unit: { kind: unit.place ? 'city' : 'county', state: 'VA', name: unit.name, county: null },
    sourceUrl: VA_CIRCUIT.url,
    officeTitle: office,
    holder,
    readOn: day,
    asOf,
    quote: parts.join(' … '),
  });
  return rowCarriesContact(row) ? null : { row, holder, fips: unit.fips, place: unit.place };
}
export function parseVaCircuit(pages: readonly (readonly PdfItem[])[], day: string): DirectoryRead {
  const { key: directory, url } = VA_CIRCUIT;
  const invalid = { kind: 'format', directory, url } as const;
  if (!vaCircuitPeriod(day) || pages.length !== 42) return invalid;
  const seen = new Set<string>(),
    keys = new Map<string, number>(),
    entries = [];
  let printed: string | undefined;
  for (const [i, page] of pages.entries()) {
    const cell = (x: number, y: number) => {
      const cells = page.filter((c) => c.x === x && c.y === y);
      return cells.length === 1 ? cells[0]?.str : undefined;
    };
    const date = cell(575, 24);
    if (
      !date ||
      (printed !== undefined && printed !== date) ||
      cell(328, 586) !== title ||
      cell(38, 565) !== 'COURT/DISTRICT/ADDRESS' ||
      cell(538, 565) !== 'CLERK/CONTACT INFORMATION' ||
      cell(297, 565) !== 'JUDGE(S)' ||
      cell(58, 24) !== 'Office of the Executive Secretary' ||
      cell(i < 9 ? 331 : 328, 24) !== 'Page ' + String(i + 1) + ' of 42'
    )
      return invalid;
    printed = date;
    for (const c of page) {
      if (c.x !== 38 || !c.str.endsWith(' Circuit Court')) continue;
      if (seen.has(c.str) || cell(c.x, c.y) !== c.str) return invalid;
      seen.add(c.str);
      const line = cell(538, c.y);
      if (!line) continue;
      const fact = vaCircuitFact([title, date, c.str, line], day);
      if (!fact) continue;
      const key = nameKey(fact.holder.first, fact.holder.last);
      if (!key) continue;
      keys.set(key, 1 + (keys.get(key) ?? 0));
      entries.push({ key, row: fact.row });
    }
  }
  const rows = entries.filter((r) => keys.get(r.key) === 1).map((r) => r.row);
  if (seen.size !== 120 || rows.length === 0) return invalid;
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, pages.length, 0, seen.size - rows.length),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
export async function readVaCircuit(ctx: RunContext): Promise<DirectoryRead> {
  const { key: directory, url } = VA_CIRCUIT;
  if (!vaCircuitPeriod(ctx.today)) return { kind: 'not_found', directory, url };
  const bytes: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'VA',
      class: 'adapter',
      transientStream: true,
      maxBytes: 1200000,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        bytes.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return readFailure(directory, failureOf(url, result));
  if (result.status !== 200 || result.aborted || result.finalUrl !== url)
    return { kind: 'fetch_error', directory, url };
  try {
    const file = Buffer.concat(bytes);
    if (file.subarray(0, 5).toString() !== '%PDF-') return { kind: 'format', directory, url };
    return parseVaCircuit(await pdfItems(file), ctx.today);
  } catch {
    return { kind: 'format', directory, url };
  }
}
