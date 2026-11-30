// PIPE-spike-labels: the ten walked roll calls
import type {
  Contest,
  FastTrackStatute,
  RecordTemplateId,
  RollCallKind,
  RollCallNotCountedReason,
  TextBasis,
  YesRelation,
} from '@citizenrun/shared/record';

export type WalkAssertion = {
  id: string;
  group: 'congress' | 'washington';
  measureKey: string | null;
  chamber: 'house' | 'senate';
  date: string | null;
  datePrefix: string | null;
  kind: RollCallKind | null;
  yesRelation: YesRelation | null;
  contest: Contest | null;
  fastTrackStatute: FastTrackStatute | null;
  storedReason: RollCallNotCountedReason | null | 'not_asserted';
  versionCode: string | null;
  versionDiffersFrom: string | null;
  codeMixed: boolean | null;
  textBasis: TextBasis | null;
  label: {
    issue: string;
    family: string | null;
    yesMeans: 'advances' | 'reverses' | 'none' | 'any';
  } | null;
  binding: boolean | null;
  counted: boolean | null;
  plainWords: RecordTemplateId | null;
};

const NONE: Omit<WalkAssertion, 'id' | 'group' | 'measureKey' | 'chamber'> = {
  date: null,
  datePrefix: null,
  kind: null,
  yesRelation: null,
  contest: null,
  fastTrackStatute: null,
  storedReason: 'not_asserted',
  versionCode: null,
  versionDiffersFrom: null,
  codeMixed: null,
  textBasis: null,
  label: null,
  binding: null,
  counted: null,
  plainWords: null,
};

/** Twelve rows; null means not asserted. */
export const WALKED: readonly WalkAssertion[] = [
  {
    ...NONE,
    id: 'hr6126',
    group: 'congress',
    measureKey: 'congress:118:hr:6126',
    chamber: 'house',
    date: '2023-11-02',
    kind: 'passage',
    yesRelation: 'for_measure',
    contest: 'contested',
    storedReason: null,
    codeMixed: true,
    label: { issue: 'defund-israel', family: 'defund-israel.military-aid-israel', yesMeans: 'any' },
    counted: false,
  },
  {
    ...NONE,
    id: 'hres771',
    group: 'congress',
    measureKey: 'congress:118:hres:771',
    chamber: 'house',
    date: '2023-10-25',
    kind: 'passage',
    contest: 'lopsided',
    storedReason: 'not_contested',
    label: { issue: 'defund-israel', family: null, yesMeans: 'any' },
    binding: false,
    counted: false,
  },
  {
    ...NONE,
    id: 'sjres41',
    group: 'congress',
    measureKey: 'congress:119:sjres:41',
    chamber: 'senate',
    date: '2025-07-30',
    kind: 'fast_track',
    fastTrackStatute: 'aeca_36b',
    contest: 'contested',
    storedReason: null,
    label: {
      issue: 'defund-israel',
      family: 'defund-israel.military-aid-israel',
      yesMeans: 'reverses',
    },
    counted: true,
  },
  // rules' value: TEST-records-motion-rules
  {
    ...NONE,
    id: 'hconres64',
    group: 'congress',
    measureKey: 'congress:119:hconres:64',
    chamber: 'house',
    date: '2025-12-17',
    kind: 'passage',
    contest: 'contested',
    storedReason: 'no_version',
    label: {
      issue: 'foreign-wars',
      family: 'foreign-wars.remove-forces-venezuela',
      yesMeans: 'advances',
    },
    counted: false,
  },
  {
    ...NONE,
    id: 'hr1834',
    group: 'congress',
    measureKey: 'congress:119:hr:1834',
    chamber: 'house',
    date: '2026-01-08',
    kind: 'passage',
    contest: 'contested',
    storedReason: null,
    versionCode: 'eh',
    label: {
      issue: 'medicare-for-all',
      family: 'medicare-for-all.premium-help',
      yesMeans: 'advances',
    },
    counted: true,
  },
  {
    ...NONE,
    id: 'hr1',
    group: 'congress',
    measureKey: 'congress:119:hr:1',
    chamber: 'house',
    date: '2025-05-22',
    kind: 'passage',
    contest: 'contested',
    codeMixed: true,
    textBasis: 'capped',
    counted: false,
  },
  {
    ...NONE,
    id: 'hjres35',
    group: 'congress',
    measureKey: 'congress:119:hjres:35',
    chamber: 'house',
    date: '2025-02-26',
    kind: 'passage',
    contest: 'contested',
    storedReason: null,
    label: { issue: 'climate', family: 'climate.emission-limits', yesMeans: 'reverses' },
    counted: true,
  },
  {
    ...NONE,
    id: 'hr6500-sep',
    group: 'congress',
    measureKey: 'congress:119:hr:6500',
    chamber: 'house',
    date: '2026-09-01',
    kind: 'passage',
    contest: 'contested',
    versionDiffersFrom: 'hr6500-jan',
    codeMixed: true,
    counted: false,
  },
  {
    ...NONE,
    id: 'hr6500-jan',
    group: 'congress',
    measureKey: 'congress:119:hr:6500',
    chamber: 'house',
    datePrefix: '2026-01',
    kind: 'passage',
    versionDiffersFrom: 'hr6500-sep',
  },
  {
    ...NONE,
    id: 'sjres98-discharge',
    group: 'congress',
    measureKey: 'congress:119:sjres:98',
    chamber: 'senate',
    date: '2026-01-08',
    kind: 'fast_track',
    fastTrackStatute: 'war_powers',
    contest: 'contested',
    storedReason: 'two_deciding_kinds',
    counted: false,
  },
  {
    ...NONE,
    id: 'sjres98-point-of-order',
    group: 'congress',
    measureKey: 'congress:119:sjres:98',
    chamber: 'senate',
    date: '2026-01-14',
    kind: 'killing',
    yesRelation: 'stopped_measure',
    contest: 'contested',
    storedReason: 'motion_kind',
    plainWords: 'record.yes_stopped_measure',
    counted: false,
  },
  // rules' value: TEST-records-motion-rules
  {
    ...NONE,
    id: 'e2shb1110',
    group: 'washington',
    measureKey: 'openstates:ocd-bill/fec5d690-b840-494a-af94-9a0ffef2a20b',
    chamber: 'house',
    date: '2023-04-18',
    kind: 'passage',
    contest: 'contested',
    storedReason: 'no_version',
    label: {
      issue: 'rent-housing',
      family: 'rent-housing.allow-more-homes',
      yesMeans: 'advances',
    },
    counted: false,
  },
];
