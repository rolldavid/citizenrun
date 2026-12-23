// Wisconsin's certified general election results (`wi-wec-results`): the Wisconsin State
// Legislature's Legislative Technology Services Bureau (LTSB) publishes certified Wisconsin Elections
// Commission (WEC) ward-level returns on its public ArcGIS Online Feature Services for the 2018,
// 2020, 2022, and 2024 general elections. Queries use server-side `outStatistics` aggregation over
// statewide and legislative/congressional district columns so each stored export is compact JSON.
// LTSB records vote columns by party code (`DEM`, `REP`, `LIB`, `GRN`, `CON`, `IND`, `NP`, `SCT`)
// rather than individual candidate names.
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { ContestAccumulator, decodeText, sortTallies } from './read.ts';
import { downloadExport } from './store.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

const SOURCE_ID = 'wi-wec-results' as const;
export const SOURCE_IDS = [SOURCE_ID] as const;

export const WI_LTSB_BASE = 'https://services1.arcgis.com/FDsAtKBk8Hy4cAH0/arcgis/rest/services';

type WiOfficePrefix = 'PRE' | 'USS' | 'GOV' | 'WAG' | 'SOS' | 'TRS' | 'USH' | 'WSS' | 'WSA';

const OFFICE_NAMES: Readonly<Record<WiOfficePrefix, string>> = {
  PRE: 'President of the United States',
  USS: 'U.S. Senator',
  GOV: 'Governor',
  WAG: 'Attorney General',
  SOS: 'Secretary of State',
  TRS: 'State Treasurer',
  USH: 'U.S. Representative',
  WSS: 'State Senator',
  WSA: 'Representative to the Assembly',
};

const PARTY_LABELS: Readonly<Record<string, string>> = {
  DEM: 'Democratic',
  REP: 'Republican',
  LIB: 'Libertarian',
  GRN: 'Green',
  WGR: 'Green',
  CON: 'Constitution',
  IND: 'Independent',
  NP: 'Independent',
};

type WiQuerySpec = {
  readonly fileName: string;
  readonly service: string;
  readonly groupBy: string | null;
  readonly fields: readonly string[];
};

/** Certified Wisconsin general elections served by the Wisconsin Legislature LTSB Feature Services. */
export const WI_ELECTION_QUERIES: Readonly<Record<string, readonly WiQuerySpec[]>> = Object.freeze({
  '2018-11-06': [
    {
      fileName: 'wi-2018-gov.json',
      service: '2012_to_2020_Election_Data_with_2020_Wards',
      groupBy: null,
      fields: [
        'GOVREP18',
        'GOVDEM18',
        'GOVLIB18',
        'GOVIND18',
        'GOVIND218',
        'GOVIND318',
        'GOVREP218',
        'GOVDEM218',
        'GOVCON18',
        'GOVDEM318',
        'GOVIND418',
        'GOVIND518',
        'GOVDEM418',
        'GOVDEM518',
        'GOVSCT18',
      ],
    },
    {
      fileName: 'wi-2018-uss-wag.json',
      service: '2012_to_2020_Election_Data_with_2020_Wards',
      groupBy: null,
      fields: [
        'USSREP18',
        'USSDEM18',
        'USSIND18',
        'USSIND218',
        'USSSCT18',
        'WAGREP18',
        'WAGDEM18',
        'WAGCON18',
        'WAGSCT18',
      ],
    },
    {
      fileName: 'wi-2018-sos-trs.json',
      service: '2012_to_2020_Election_Data_with_2020_Wards',
      groupBy: null,
      fields: [
        'SOSREP18',
        'SOSDEM18',
        'SOSGRN18',
        'SOSSCT18',
        'TRSREP18',
        'TRSDEM18',
        'TRSCON18',
        'TRSSCT18',
      ],
    },
    {
      fileName: 'wi-2018-con.json',
      service: '2012_to_2020_Election_Data_with_2020_Wards',
      groupBy: 'CON',
      fields: ['USHREP18', 'USHDEM18', 'USHIND18', 'USHIND218', 'USHDEM218', 'USHSCT18'],
    },
    {
      fileName: 'wi-2018-sen.json',
      service: '2012_to_2020_Election_Data_with_2020_Wards',
      groupBy: 'SEN',
      fields: ['WSSREP18', 'WSSDEM18', 'WSSIND18', 'WSSSCT18'],
    },
    {
      fileName: 'wi-2018-asm.json',
      service: '2012_to_2020_Election_Data_with_2020_Wards',
      groupBy: 'ASM',
      fields: ['WSAREP18', 'WSADEM18', 'WSAIND18', 'WSALIB18', 'WSACON18', 'WSAREP218', 'WSASCT18'],
    },
  ],
  '2020-11-03': [
    {
      fileName: 'wi-2020-pre.json',
      service: '2012_to_2020_Election_Data_with_2020_Wards',
      groupBy: null,
      fields: [
        'PREDEM20',
        'PREREP20',
        'PRECON20',
        'PREIND20',
        'PREIND220',
        'PREIND320',
        'PREIND420',
        'PREIND520',
        'PREIND620',
        'PREIND720',
        'PREIND820',
        'PREIND920',
        'PRESCT20',
      ],
    },
    {
      fileName: 'wi-2020-con.json',
      service: '2012_to_2020_Election_Data_with_2020_Wards',
      groupBy: 'CON',
      fields: ['USHDEM20', 'USHREP20', 'USHIND20', 'USHSCT20'],
    },
    {
      fileName: 'wi-2020-sen.json',
      service: '2012_to_2020_Election_Data_with_2020_Wards',
      groupBy: 'SEN',
      fields: ['WSSDEM20', 'WSSREP20', 'WSSIND20', 'WSSSCT20'],
    },
    {
      fileName: 'wi-2020-asm.json',
      service: '2012_to_2020_Election_Data_with_2020_Wards',
      groupBy: 'ASM',
      fields: ['WSADEM20', 'WSAREP20', 'WSACON20', 'WSAIND20', 'WSASCT20'],
    },
  ],
  '2022-11-08': [
    {
      fileName: 'wi-2022-gov-uss.json',
      service: '2022_Election_Data_wtih_2022_Wards',
      groupBy: null,
      fields: [
        'GOVDEM22',
        'GOVREP22',
        'GOVIND22',
        'GOVIND222',
        'GOVSCT22',
        'USSDEM22',
        'USSREP22',
        'USSIND22',
        'USSSCT22',
      ],
    },
    {
      fileName: 'wi-2022-statewide.json',
      service: '2022_Election_Data_wtih_2022_Wards',
      groupBy: null,
      fields: [
        'WAGDEM22',
        'WAGREP22',
        'WAGSCT22',
        'SOSDEM22',
        'SOSREP22',
        'SOSIND22',
        'SOSLIB22',
        'SOSSCT22',
        'TRSDEM22',
        'TRSREP22',
        'TRSCON22',
        'TRSSCT22',
      ],
    },
    {
      fileName: 'wi-2022-con.json',
      service: '2022_Election_Data_wtih_2022_Wards',
      groupBy: 'CON2021',
      fields: [
        'USHDEM22',
        'USHREP22',
        'USHIND22',
        'USHIND222',
        'USHIND322',
        'USHIND422',
        'USHIND522',
        'USHLIB22',
        'USHSCT22',
      ],
    },
    {
      fileName: 'wi-2022-sen.json',
      service: '2022_Election_Data_wtih_2022_Wards',
      groupBy: 'SEN2021',
      fields: ['WSSDEM22', 'WSSREP22', 'WSSSCT22'],
    },
    {
      fileName: 'wi-2022-asm.json',
      service: '2022_Election_Data_wtih_2022_Wards',
      groupBy: 'ASM2021',
      fields: ['WSADEM22', 'WSAREP22', 'WSAIND22', 'WSALIB22', 'WSASCT22'],
    },
  ],
  '2024-11-05': [
    {
      fileName: 'wi-2024-pre.json',
      service: '2024_Election_Data_with_2025_Wards',
      groupBy: null,
      fields: [
        'PREDEM24',
        'PREREP24',
        'PRECON24',
        'PRELIB24',
        'PRENP124',
        'PRENP224',
        'PRENP324',
        'PRENP424',
        'PRENP524',
        'PRENP624',
        'PRENP724',
        'PRENP824',
        'PRESCT24',
        'PREWGR24',
      ],
    },
    {
      fileName: 'wi-2024-uss.json',
      service: '2024_Election_Data_with_2025_Wards',
      groupBy: null,
      fields: ['USSDEM24', 'USSREP24', 'USSIND124', 'USSIND224', 'USSNP124', 'USSSCT24'],
    },
  ],
});

/** Builds the ArcGIS REST `outStatistics` query URL for one LTSB slice. */
export function wiQueryUrl(spec: WiQuerySpec): string {
  const stats = spec.fields.map((field) => ({
    statisticType: 'sum',
    onStatisticField: field,
    outStatisticFieldName: field,
  }));
  const params = new URLSearchParams({
    where: '1=1',
    outStatistics: JSON.stringify(stats),
    f: 'json',
  });
  if (spec.groupBy !== null) {
    params.set('groupByFieldsForStatistics', spec.groupBy);
  }
  return `${WI_LTSB_BASE}/${spec.service}/FeatureServer/0/query?${params.toString()}`;
}

const ArcGisResponseSchema = z.object({
  features: z.array(
    z.object({
      attributes: z.record(z.string(), z.union([z.number(), z.string(), z.null()])),
    }),
  ),
});

/** Matches LTSB vote field names such as `PREDEM24`, `GOVIND222`, `PRENP324`, `USHSCT22`. */
const VOTE_FIELD =
  /^(PRE|USS|GOV|WAG|SOS|TRS|USH|WSS|WSA)(DEM|REP|LIB|GRN|WGR|CON|IND|NP|SCT|TOT)(\d?)\d{2}$/u;
const DISTRICT_FIELD = /^(?:CON|SEN|ASM)(?:20\d{2})?$/u;

function districtOf(attributes: Readonly<Record<string, number | string | null>>): string | null {
  for (const [key, value] of Object.entries(attributes)) {
    if (!DISTRICT_FIELD.test(key)) continue;
    if (value === null) return null;
    const text = String(value)
      .trim()
      .replace(/^0+(?=\d)/u, '');
    return text === '' ? null : text;
  }
  return null;
}

/** Parses one ArcGIS FeatureServer `outStatistics` JSON answer into contest tallies. */
export function parseWiArcGisJson(raw: Uint8Array, date: string): readonly ContestTally[] {
  let json: unknown;
  try {
    json = JSON.parse(decodeText(raw)) as unknown;
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the export is not valid JSON');
  }
  const parsed = ArcGisResponseSchema.safeParse(json);
  if (!parsed.success) {
    throw new ResultsFormatError(SOURCE_ID, 'the export is not an ArcGIS FeatureServer response');
  }
  const year = date.slice(0, 4);
  const electionLabel = `${year} General Election`;
  const contests = new Map<string, ContestAccumulator>();
  let recognizedVoteField = false;

  for (const feature of parsed.data.features) {
    const district = districtOf(feature.attributes);
    for (const [field, value] of Object.entries(feature.attributes)) {
      const match = VOTE_FIELD.exec(field);
      if (match === null) continue;
      recognizedVoteField = true;
      const officeCode = match[1] as WiOfficePrefix;
      const partyCode = match[2] ?? '';
      const slot = match[3] ?? '';
      if (partyCode === 'TOT') continue;
      if (value === null) continue;
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
        throw new ResultsFormatError(SOURCE_ID, `invalid vote value in field ${field}`);
      }
      const votes = Math.round(value);
      if (votes === 0) continue;

      const baseOffice = OFFICE_NAMES[officeCode];
      const isDistrictOffice = officeCode === 'USH' || officeCode === 'WSS' || officeCode === 'WSA';
      if (isDistrictOffice && district === null) continue;
      const contestName =
        isDistrictOffice && district !== null ? `${baseOffice} District ${district}` : baseOffice;
      const key = `${contestName}\u0000${district ?? ''}`;
      let contest = contests.get(key);
      if (contest === undefined) {
        contest = new ContestAccumulator(contestName, {
          districtText: isDistrictOffice ? district : null,
          partyText: null,
          electionLabel,
        });
        contests.set(key, contest);
      }
      if (partyCode === 'SCT') {
        contest.add({
          choice: 'Write-in',
          namedWriteIn: null,
          partyText: null,
          votes,
          place: null,
          magnitude: 1,
        });
        continue;
      }
      const partyLabel = PARTY_LABELS[partyCode] ?? partyCode;
      const choiceName =
        slot === '' ? `${partyLabel} Candidate` : `${partyLabel} Candidate ${slot}`;
      contest.add({
        choice: choiceName,
        namedWriteIn: null,
        partyText: partyLabel,
        votes,
        place: null,
        magnitude: 1,
      });
    }
  }

  if (parsed.data.features.length > 0 && !recognizedVoteField) {
    throw new ResultsFormatError(SOURCE_ID, 'the export holds no recognized LTSB vote fields');
  }
  return sortTallies([...contests.values()].map((contest) => contest.tally(SOURCE_ID, null)));
}

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'WI',
  status: 'export',
  resolver: 'inventory',
  certifiedLabel: null,
  severalPerDate: true,
  parserVersion: 2,

  expectedExportUrls(date: string): readonly string[] {
    return (WI_ELECTION_QUERIES[date] ?? []).map(wiQueryUrl);
  },

  listDates(): Promise<readonly string[] | null> {
    return Promise.resolve(Object.keys(WI_ELECTION_QUERIES).sort());
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    const specs = WI_ELECTION_QUERIES[date];
    if (specs === undefined) return null;
    let first: StoredExport | null = null;
    for (const spec of specs) {
      const stored = await downloadExport(ctx, SOURCE, {
        date,
        url: wiQueryUrl(spec),
        fileName: spec.fileName,
        previous,
      });
      first ??= stored;
    }
    return first;
  },

  parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    return Promise.resolve().then(() => parseWiArcGisJson(raw, date));
  },

  certifiedStored(_stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    return Promise.resolve().then(() => {
      const parsed = ArcGisResponseSchema.safeParse(JSON.parse(decodeText(raw)) as unknown);
      return parsed.success && parsed.data.features.length > 0;
    });
  },
};

export const wiResults: StateResultsSource = SOURCE;
