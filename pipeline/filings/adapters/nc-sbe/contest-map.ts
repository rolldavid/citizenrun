// North Carolina's contest map (PIPE-filings contest maps): the State Board's contest names placed on
// the offices of the state's stage outputs. Each rule reads the normalised contest name; the county
// a rule names scopes its jurisdiction. A rule places a row only when exactly one office qualifies
// (an office with an election on the row's date wins a tie of several); otherwise the row's office
// hint is null and the worker's matcher takes it.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { matchesSubDistrictKey, subDistrictLabel } from '../../../lib/district-keys.ts';
import { senateSeatOfYear } from '../../../sources/state-results/contest-maps/senate.ts';
import { normaliseOfficeText } from '../../filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../types.ts';

export type ContestRule = {
  readonly id: string;
  readonly test: RegExp;
  readonly resolve: (
    m: RegExpExecArray,
    row: AllowedFilingRow,
    parse: ParseContext,
  ) => string | null;
};

/** A district or seat label as the file writes it: `DISTRICT 04`, `DIST 1 SEAT 1`, `WARD 2`, `SEAT 3`, `AREA I`. */
const DISTRICT = String.raw`(?<district>(?:district|dist|ward|seat|area) [a-z0-9]+(?: seat [a-z0-9]+)?)`;
/** Compass direction words used in named municipal/county wards and districts. */
const COMPASS = String.raw`(?:north[- ]?east|north[- ]?west|south[- ]?east|south[- ]?west|north|south|east|west|central)`;
/** Ordinal words used in named wards and districts (`FIRST WARD` through `TWELFTH WARD`). */
const ORDINAL_WORD = String.raw`(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth)`;
/** Local board district/ward/seat labels, including ordinal, directional, `EAST END`, and `AT-LARGE <ward>` (kept distinct from bare `<ward>`). */
const LOCAL_DISTRICT = String.raw`(?<district>(?:at[- ]large )?(?:(?:district|dist\.?|ward|seat|area) (?:${COMPASS}|[a-z0-9]+)(?: seat [a-z0-9]+)?|\d{1,3}(?:st|nd|rd|th) (?:ward|district|dist\.?|seat|area)|${ORDINAL_WORD} (?:ward|district|dist\.?|seat|area)|${COMPASS} (?:ward|district|dist\.?|seat|area|end)))`;
/** The rest of a contest name after its body: a local district label, or other words (`at-large`, `chairman`). */
const TAIL = String.raw`(?: (?:${LOCAL_DISTRICT}|[^()]+?))?`;
/** A trailing note in parentheses (`(UNEXPIRED)`, `(NORTH)`) or pre-2014 party suffix (`- DEM`). */
const NOTE = String.raw`(?: \([^()]*\)|\s+-\s+(?:dem|rep|lib|grn|cst))?`;

function rx(source: string): RegExp {
  return new RegExp(`^(?:${source})$`, 'u');
}

function named(m: RegExpExecArray, group: string): string {
  return m.groups?.[group] ?? '';
}

/** Jurisdictions of `kind` whose normalised name is one of `names`. */
function jurisdictionsNamed(
  parse: ParseContext,
  kind: string,
  names: readonly string[],
): ContestJurisdiction[] {
  const wanted = new Set(names);
  return parse.jurisdictions.filter(
    (unit) => unit.kind === kind && wanted.has(normaliseOfficeText(unit.name)),
  );
}

/** The offices of the given jurisdictions that pass `keep`. */
function officesIn(
  parse: ParseContext,
  units: readonly ContestJurisdiction[],
  keep: (office: ContestOffice) => boolean,
): ContestOffice[] {
  const keys = new Set(units.map((unit) => unit.key));
  return parse.offices.filter((office) => keys.has(office.jurisdictionKey) && keep(office));
}

/** The one qualifying office's slug: alone, or the only one with an election on the row's date; else null. */
function pickOne(
  offices: readonly ContestOffice[],
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  const [only] = offices;
  if (offices.length === 1 && only !== undefined) {
    return only.slug;
  }
  const dated = offices.filter((office) =>
    parse.elections.some(
      (election) => election.officeSlug === office.slug && election.date === row.election_date,
    ),
  );
  const [first] = dated;
  return dated.length === 1 && first !== undefined ? first.slug : null;
}

/** The number a title or label ends with (`district 012` is 12), or null. */
function trailingNumber(text: string): number | null {
  const match = /(\d+)$/u.exec(text);
  return match === null ? null : Number(match[1]);
}

/** Offices of a state-wide body by type whose title ends with the label's district number. */
function districtSeat(officeTypeId: string) {
  return (m: RegExpExecArray, row: AllowedFilingRow, parse: ParseContext): string | null => {
    const number = trailingNumber(named(m, 'district'));
    if (number === null) {
      return null;
    }
    return pickOne(
      parse.offices.filter(
        (office) =>
          office.officeTypeId === officeTypeId &&
          trailingNumber(normaliseOfficeText(office.title)) === number,
      ),
      row,
      parse,
    );
  };
}

/** A body's offices narrowed by the contest's seat words: `at large` or the district label the title ends with. */
function bySeat(offices: readonly ContestOffice[], seatWords: string): ContestOffice[] {
  if (offices.length <= 1) {
    return [...offices];
  }
  const words = seatWords.replaceAll('-', ' ').trim();
  if (words === '') {
    return [...offices];
  }
  return offices.filter((office) =>
    normaliseOfficeText(office.title).replaceAll('-', ' ').endsWith(words),
  );
}

/** The words of a contest name after a matched body, without a trailing note. */
function seatWordsOf(m: RegExpExecArray, body: string): string {
  const rest = m[0].slice(m[0].lastIndexOf(body) + body.length);
  return rest
    .replace(/\([^()]*\)$/u, '')
    .replace(/\s+-\s+(?:dem|rep|lib|grn|cst)$/u, '')
    .trim();
}

// Office titles from the North Carolina rows of data/local-contests.yaml and the
// corresponding whole-unit TIGER layer for an expressly at-large contest.
const BOARD_INVENTORY = new Map([
  ['county-commission', { titles: ['board of commissioners'], whole: /^tiger:county:37\d{3}$/u }],
  ['school-board', { titles: ['board of education'], whole: /^tiger:unsd:37\d{5}$/u }],
  [
    'city-council',
    {
      titles: [
        'council',
        'board of commissioners',
        'commissioner',
        'alderman',
        'board of aldermen',
      ],
      whole: /^tiger:place:37\d{5}$/u,
    },
  ],
]);

/** A numbered, lettered, or ordinal inventory label may be padded or explicitly labelled.
 * A seat or an area is not interchangeable with a district even when their numbers agree. */
function numberedLabels(words: string): string[] {
  const ord = /^(\d{1,2})(?:st|nd|rd|th) (ward|district)$/u.exec(words);
  const normalized = ord?.[1] !== undefined && ord[2] !== undefined ? `${ord[2]} ${ord[1]}` : words;
  const letter = /^(district|dist\.?|ward|area|seat) ([a-z])$/u.exec(normalized);
  if (letter?.[1] !== undefined && letter[2] !== undefined) {
    const kind = letter[1].startsWith('dist') ? 'district' : letter[1];
    const code = letter[2];
    return kind === 'district' || kind === 'ward' ? [`${kind}-${code}`, code] : [`${kind}-${code}`];
  }
  const match = /^(district|dist\.?|ward|area|seat) (\d{1,3})$/u.exec(normalized);
  if (match === null || Number(match[2]) === 0) {
    return [];
  }
  const type = match[1] ?? '';
  const kind = type.startsWith('dist') ? 'district' : type;
  const number = String(Number(match[2]));
  const labels: string[] = [];
  for (let width = number.length; width <= 3; width += 1) {
    const code = number.padStart(width, '0');
    labels.push(`${kind}-${code}`);
    if (kind === 'district' || kind === 'ward') {
      labels.push(code);
    }
  }
  return labels;
}

/** Municipal inventory titles compatible with a matched contest body. */
function municipalBoardTitles(body: string): readonly string[] {
  if (body.includes('council')) return ['council'];
  if (
    body.includes('board of commissioners') ||
    body.includes('board of town commissioners') ||
    body.includes('board of city commissioners') ||
    body.includes('board of village commissioners')
  ) {
    return ['board of commissioners', 'commissioner'];
  }
  if (body.includes('commissioner')) return ['commissioner', 'board of commissioners'];
  if (body.includes('alder')) return ['alderman', 'board of aldermen'];
  return [];
}

/** Both the inventory title and district must identify the contest's seat, even on a partial board. */
function boardSeat(
  offices: readonly ContestOffice[],
  m: RegExpExecArray,
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  const words = seatWordsOf(m, named(m, 'body'));
  const [first] = offices;
  if (first === undefined || offices.some((o) => o.jurisdictionKey !== first.jurisdictionKey)) {
    return null;
  }
  const municipal = first.officeTypeId === 'city-council';
  if (
    municipal &&
    !offices.some((o) => {
      const seatLabel = subDistrictLabel(o.districtKey, first.jurisdictionKey);
      return seatLabel !== null && /^\d{3}$/u.test(seatLabel);
    })
  ) {
    return pickOne(bySeat(offices, words), row, parse);
  }
  const unit = parse.jurisdictions.find((j) => j.key === first.jurisdictionKey);
  const board = BOARD_INVENTORY.get(first.officeTypeId);
  if (
    unit === undefined ||
    board === undefined ||
    m[0].endsWith(')') ||
    /\s+-\s+(?:dem|rep|lib|grn|cst)$/u.test(m[0])
  ) {
    return null;
  }
  const allowedTitles = municipal ? municipalBoardTitles(named(m, 'body')) : board.titles;
  if (allowedTitles.length === 0) {
    return null;
  }
  const county =
    named(m, 'county') ||
    /^(?<county>.+) county(?: public)?$/u.exec(named(m, 'unit'))?.groups?.['county'];
  if (
    county !== undefined &&
    row.jurisdiction_text !== null &&
    normaliseOfficeText(row.jurisdiction_text).replace(/ county$/u, '') !== county
  ) {
    return null;
  }
  const seat = words.replace(/^member /u, '');
  if (row.district_text !== null && normaliseOfficeText(row.district_text) !== seat) {
    return null;
  }
  // Preserve the school-system hint in older contexts with only a whole-body placeholder.
  // A placeholder never identifies a member or contributes office facts.
  if (
    offices.length === 1 &&
    first.placeholder &&
    first.officeTypeId === 'school-board' &&
    first.title === unit.name &&
    board.whole.test(first.districtKey) &&
    (seat === '' ||
      seat === 'at large' ||
      seat === 'at-large' ||
      numberedLabels(seat).length > 0) &&
    parse.districts.some(
      (d) => d.key === first.districtKey && d.jurisdictionKey === unit.key && d.name === unit.name,
    )
  ) {
    return first.slug;
  }
  const whole =
    seat === 'at-large' ||
    seat === 'at large' ||
    (seat === '' && !municipal && offices.length === 1);
  const labels = numberedLabels(seat);
  const matches = offices.filter((office) =>
    whole
      ? board.whole.test(office.districtKey)
      : labels.some((label) => matchesSubDistrictKey(office.districtKey, unit.key, label)),
  );
  const [only] = matches;
  if (matches.length !== 1 || only === undefined || only.placeholder) {
    return null;
  }
  const districts = parse.districts.filter((d) => d.key === only.districtKey);
  const [district] = districts;
  if (
    districts.length !== 1 ||
    district?.jurisdictionKey !== unit.key ||
    parse.offices.filter((o) => o.slug === only.slug).length !== 1
  ) {
    return null;
  }
  const rawLabel = whole ? '' : (subDistrictLabel(only.districtKey, unit.key) ?? '');
  const label = rawLabel.replace('-', ' ');
  const districtOk =
    normaliseOfficeText(district.name) ===
      normaliseOfficeText(whole ? unit.name : `${unit.name} ${label}`) ||
    (!whole && normaliseOfficeText(district.name) === normaliseOfficeText(label));
  if (!districtOk) {
    return null;
  }
  const officeNorm = normaliseOfficeText(only.title);
  return allowedTitles.some((boardTitle) => {
    const title = `${unit.name} ${boardTitle}`;
    return officeNorm === normaliseOfficeText(whole ? title : `${title}, ${label}`);
  })
    ? only.slug
    : null;
}

/** The county jurisdiction a contest names (`durham` is `Durham County`). */
function countyNamed(parse: ParseContext, county: string): ContestJurisdiction[] {
  return jurisdictionsNamed(parse, 'county', [`${county} county`]);
}

const MUNICIPAL_BODY =
  'board of (?:(?:city|town|village) )?(?:commissioners|alder(?:men|persons?)|council(?:men|members|persons?)?|trustees)|(?:city|town|village) board of (?:commissioners|alder(?:men|persons?)|trustees)|city council|town council|village council|council members?|councilmembers?|council(?:man|men|woman|women|person|persons)|council|commissioners?|alder(?:man|men|woman|women|person|persons)|trustees?|mayor';

/** North Carolina's ten Council of State offices from data/templates/nc.yaml. */
const NC_STATEWIDE: Readonly<
  Record<string, { readonly officeTypeId: string; readonly title: string }>
> = {
  governor: { officeTypeId: 'governor', title: 'governor' },
  'lieutenant governor': {
    officeTypeId: 'statewide-executive-other',
    title: 'lieutenant governor',
  },
  'attorney general': { officeTypeId: 'attorney-general', title: 'attorney general' },
  auditor: { officeTypeId: 'statewide-executive-other', title: 'state auditor' },
  'state auditor': { officeTypeId: 'statewide-executive-other', title: 'state auditor' },
  'commissioner of agriculture': {
    officeTypeId: 'statewide-executive-other',
    title: 'commissioner of agriculture',
  },
  'commissioner of insurance': {
    officeTypeId: 'insurance-commissioner',
    title: 'commissioner of insurance',
  },
  'commissioner of labor': {
    officeTypeId: 'labor-commissioner',
    title: 'commissioner of labor',
  },
  'secretary of state': { officeTypeId: 'secretary-of-state', title: 'secretary of state' },
  'superintendent of public instruction': {
    officeTypeId: 'statewide-executive-other',
    title: 'superintendent of public instruction',
  },
  treasurer: { officeTypeId: 'state-treasurer', title: 'state treasurer' },
  'state treasurer': { officeTypeId: 'state-treasurer', title: 'state treasurer' },
};

/** The contest rules, in the order they are tried. */
export const NC_CONTEST_RULES: readonly ContestRule[] = [
  {
    id: 'us-senate',
    test: rx(String.raw`(?:u\.? ?s\.?|united states) senat(?:e|or)${NOTE}`),
    resolve: (_m, row, parse) =>
      pickOne(
        parse.offices.filter((office) => office.officeTypeId === 'us-senate'),
        row,
        parse,
      ) ?? senateSeatOfYear(row, parse),
  },
  {
    id: 'statewide',
    test: rx(
      String.raw`(?:(?:nc|north carolina) )?(?<office>governor|lieutenant governor|attorney general|(?:state )?auditor|commissioner of agriculture|commissioner of insurance|commissioner of labor|secretary of state|superintendent of public instruction|(?:state )?treasurer)${NOTE}`,
    ),
    resolve: (m, row, parse) => {
      const target = NC_STATEWIDE[named(m, 'office')];
      if (target === undefined) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === 'state:NC' &&
            office.officeTypeId === target.officeTypeId &&
            normaliseOfficeText(office.title) === target.title,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'us-house',
    test: rx(
      String.raw`(?:u\.? ?s\.?|united states) (?:house of representatives|representative) ${DISTRICT}${NOTE}`,
    ),
    resolve: districtSeat('us-house'),
  },
  {
    id: 'state-senate',
    test: rx(String.raw`(?:nc|north carolina) state senat(?:e|or) ${DISTRICT}${NOTE}`),
    resolve: districtSeat('state-senate'),
  },
  {
    id: 'state-house',
    test: rx(String.raw`(?:nc|north carolina) house of representatives ${DISTRICT}${NOTE}`),
    resolve: districtSeat('state-house'),
  },
  {
    id: 'trial-judge',
    test: rx(
      String.raw`(?:(?:nc|north carolina) )?(?<court>superior|district) court judge (?<district>(?:district|dist) (?<code>0*[1-9]\d?[a-z]?) seat (?<seat>0*[1-9]\d?))(?: \([^()]*\)|\s+-\s+(?:dem|rep|lib|grn|cst))*`,
    ),
    resolve: (m, row, parse) => {
      // North Carolina renumbered superior and district court districts effective 2024
      // (S.L. 2023-134 § 16.21). Pre-2024 files carry obsolete district numbers and must not
      // be matched by number onto post-2023 trial-court offices.
      if (row.election_date < '2024-01-01') {
        return null;
      }
      const court = named(m, 'court');
      const code = named(m, 'code')
        .replace(/^0+(?=\d)/u, '')
        .toLowerCase();
      const seat = named(m, 'seat').replace(/^0+(?=\d)/u, '');
      if ((court !== 'superior' && court !== 'district') || code === '' || seat === '') {
        return null;
      }
      const wanted = `${court} court judge, ${court} court district ${code}, seat ${seat}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.officeTypeId === 'trial-judge' &&
            normaliseOfficeText(office.title) === wanted,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'district-attorney',
    test: rx(
      String.raw`(?:(?:nc|north carolina) )?district attorney (?:prosecutorial )?(?:district|dist) (?<code>0*[1-9]\d?[a-z]?)${NOTE}|(?:prosecutorial )?(?:district|dist) (?<code2>0*[1-9]\d?[a-z]?) district attorney${NOTE}`,
    ),
    resolve: (m, row, parse) => {
      const rawCode = (named(m, 'code') || named(m, 'code2'))
        .replace(/^0+(?=\d)/u, '')
        .toLowerCase();
      if (rawCode === '') return null;
      const wanted = `district attorney, prosecutorial district ${rawCode}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.officeTypeId === 'district-attorney' &&
            normaliseOfficeText(office.title) === wanted,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'county-row-office',
    test: rx(
      String.raw`(?:(?<county>.+?) county )?(?<office>sheriff|clerk of (?:the )?superior court|clerk superior court|register of deeds|coroner|surveyor)${NOTE}`,
    ),
    resolve: (m, row, parse) => {
      const county =
        named(m, 'county') ||
        normaliseOfficeText(row.jurisdiction_text ?? '')
          .replace(/ county$/u, '')
          .trim();
      if (county === '') return null;
      const office = named(m, 'office').replace(
        /^clerk (?:of )?(?:the )?superior court$/u,
        'clerk of superior court',
      );
      const title = `${county} county ${office}`;
      return pickOne(
        officesIn(
          parse,
          countyNamed(parse, county),
          (officeRec) => normaliseOfficeText(officeRec.title) === title,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'county-commission',
    test: rx(
      String.raw`(?:(?<county>.+?) county (?<body>(?:board|bd) of (?:county )?commissioners|county commissioners?|commissioners?|commission)|(?<county2>.+?) (?<body>(?:board|bd) of county commissioners)|(?<body>(?:board|bd) of (?:county )?commissioners|county commissioners?))${TAIL}${NOTE}`,
    ),
    resolve: (m, row, parse) => {
      const county =
        named(m, 'county') ||
        named(m, 'county2') ||
        normaliseOfficeText(row.jurisdiction_text ?? '')
          .replace(/ county$/u, '')
          .trim();
      if (county === '') {
        return null;
      }
      const units = countyNamed(parse, county);
      if (units.length !== 1) {
        return null;
      }
      const offices = officesIn(
        parse,
        units,
        (office) => office.officeTypeId === 'county-commission',
      );
      return boardSeat(offices, m, row, parse);
    },
  },
  {
    id: 'school-board',
    test: rx(
      String.raw`(?:(?<unit>.+?) (?:schools )?(?<body>(?:board|bd) of (?:education|ed)|school board(?! of (?:education|ed)))|(?<body>(?:board|bd) of (?:education|ed)|school board(?! of (?:education|ed))))${TAIL}${NOTE}`,
    ),
    resolve: (m, row, parse) => {
      const rawUnit = named(m, 'unit');
      const fallbackCounty = normaliseOfficeText(row.jurisdiction_text ?? '')
        .replace(/ county$/u, '')
        .trim();
      const unit =
        rawUnit !== '' ? rawUnit : fallbackCounty !== '' ? `${fallbackCounty} county` : '';
      if (unit === '') return null;
      const isBoard = (office: ContestOffice): boolean => office.officeTypeId === 'school-board';
      let units = jurisdictionsNamed(parse, 'school_district', [
        unit,
        `${unit} district`,
        `${unit} school district`,
        `${unit} schools`,
        `${unit} public schools`,
        `${unit} city schools`,
        `${unit} county schools`,
        `${unit} county school district`,
      ]);
      const county = /^(?<county>.+) county$/u.exec(unit)?.groups?.['county'];
      if (units.length === 0 && county !== undefined && !m[0].startsWith(`${unit} schools `)) {
        // A county may contain multiple systems even if only one has an office in this context.
        const parents = countyNamed(parse, county);
        if (parents.length !== 1) {
          return null;
        }
        units = parse.jurisdictions.filter(
          (candidate) =>
            candidate.kind === 'school_district' && candidate.parentKey === parents[0]?.key,
        );
      }
      return units.length === 1 ? boardSeat(officesIn(parse, units, isBoard), m, row, parse) : null;
    },
  },
  {
    id: 'municipal',
    test: rx(
      String.raw`(?:(?<kind>city|town|village) of (?<place>.+?)|(?<place2>.+?) (?<kind2>city|town|village)) (?:\k<kind>\k<kind2> )?(?<body>${MUNICIPAL_BODY})${TAIL}${NOTE}`,
    ),
    resolve: (m, row, parse) => {
      const place = named(m, 'place') || named(m, 'place2');
      const kind = named(m, 'kind') || named(m, 'kind2');
      let units = jurisdictionsNamed(parse, 'city', [`${place} ${kind}`]);
      if (units.length === 0) {
        // Cities whose own name ends with `City` (Bessemer City, Elizabeth City, Forest City)
        // lose their trailing `city` when the repeated-kind group absorbs it.
        units = jurisdictionsNamed(parse, 'city', [
          `${place} city ${kind}`,
          `${place} city`,
          `${place} town`,
          `${place} village`,
        ]);
      }
      if (units.length !== 1) {
        return null;
      }
      const body = named(m, 'body');
      if (body === 'mayor') {
        return pickOne(
          officesIn(parse, units, (office) => office.officeTypeId === 'mayor'),
          row,
          parse,
        );
      }
      const offices = officesIn(parse, units, (office) => office.officeTypeId === 'city-council');
      return boardSeat(offices, m, row, parse);
    },
  },
  {
    id: 'soil-water',
    test: rx(
      String.raw`(?<name>.+?) soil and water conservation district(?: supervisors?)?${NOTE}`,
    ),
    resolve: (m, row, parse) => {
      // `ANSON - BROWN CREEK` and `ALBEMARLE-CAMDEN` name the district after the county or region.
      const name = named(m, 'name');
      const bases = new Set([
        name,
        name.slice(name.lastIndexOf(' - ') + 1).replace(/^- /u, ''),
        name.slice(name.lastIndexOf('-') + 1).trim(),
      ]);
      const names = [...bases].flatMap((base) => [
        `${base} soil and water conservation district`,
        `${base} county soil and water conservation district`,
        `${base} soil conservation district`,
        `${base} county soil conservation district`,
      ]);
      return pickOne(
        officesIn(
          parse,
          jurisdictionsNamed(parse, 'special_district', names),
          (office) => office.officeTypeId === 'soil-water-conservation-board',
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'sanitary-district',
    test: rx(
      String.raw`(?:[a-z .'-]+? - )?(?<name>.+?) sanitary (?<land>land |water and sewer )?(?:district|dist|board)(?: [^()]+)?${NOTE}`,
    ),
    resolve: (m, row, parse) => {
      const name = named(m, 'name');
      return pickOne(
        officesIn(
          parse,
          jurisdictionsNamed(parse, 'special_district', [
            `${name} sanitary district`,
            `${name} sanitary land district`,
            `${name} sanitary water and sewer district`,
          ]),
          () => true,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'hospital-district',
    test: rx(
      String.raw`(?:[a-z .'-]+? - )?(?<name>.+?) hospital (?:board of trustees|authority|district)(?: [^()]+)?${NOTE}`,
    ),
    resolve: (m, row, parse) => {
      const name = named(m, 'name');
      return pickOne(
        officesIn(
          parse,
          jurisdictionsNamed(parse, 'special_district', [
            `${name} hospital`,
            `${name} hospital authority`,
            `${name} hospital district`,
            `${name} memorial hospital`,
          ]),
          (office) => office.officeTypeId === 'hospital-district-board',
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'water-sewer-district',
    test: rx(
      String.raw`(?:[a-z .'-]+? - )?(?<name>.+?) (?:water and sewer|water|sewer) (?:authority|district|board|h2go)(?: [^()]+)?${NOTE}`,
    ),
    resolve: (m, row, parse) => {
      const name = named(m, 'name');
      return pickOne(
        officesIn(
          parse,
          jurisdictionsNamed(parse, 'special_district', [
            `${name} water and sewer district`,
            `${name} water and sewer authority`,
            `${name} water district`,
            `${name} water authority`,
            `${name} water board`,
            `${name} sewer district`,
            `${name} sewer authority`,
          ]),
          (office) => office.officeTypeId === 'water-district-board',
        ),
        row,
        parse,
      );
    },
  },
];

/** Each rule's test without regard to case, for contest names as the file writes them. */
const CASELESS_TESTS: readonly RegExp[] = NC_CONTEST_RULES.map(
  (rule) => new RegExp(rule.test.source, 'iu'),
);

/** The first rule whose test matches the contest name, with its match; null when none does. */
function firstMatch(
  contestName: string,
  caseless: boolean,
): { rule: ContestRule; match: RegExpExecArray } | null {
  for (const [index, rule] of NC_CONTEST_RULES.entries()) {
    const test = caseless ? CASELESS_TESTS[index] : rule.test;
    const match = test?.exec(contestName) ?? null;
    if (match !== null) {
      return { rule, match };
    }
  }
  return null;
}

/** The slug of the one office the first matching rule places; null when no rule matches or a rule finds none or several. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  const found = firstMatch(normaliseOfficeText(row.office_text), false);
  return found === null ? null : found.rule.resolve(found.match, row, parse);
}

/** The district or seat label (`DISTRICT 04`, `WARD 2`, `SEAT 3`) the first matching rule captures, as the file writes it; else null. */
export function ncDistrictText(contestName: string): string | null {
  const written = contestName.normalize('NFKC').replace(/\s+/gu, ' ').trim();
  const found = firstMatch(written, true);
  const label = found?.match.groups?.['district'];
  return label === undefined || label === '' ? null : label;
}
