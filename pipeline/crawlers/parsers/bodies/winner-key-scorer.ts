// Lightweight two-pass logistic scorer and second-check filter for winner-key board readings.
// Pure TypeScript (no numpy or external files). Enforces in both types and runtime that scored
// candidates can ONLY filter winner-key-anchored rows and are never published alone.
import type { DomSegment } from './winner-key-dom.ts';
import type { NameKey, NameLexicon } from './winner-key-names.ts';
import { DEFAULT_NAME_LEXICON, matchNameKey, shortPersonKey } from './winner-key-names.ts';
import type {
  BuildBoardPageInput,
  ParsedBoardPage,
  WinnerKeyReadResult,
  WinnerKeyRow,
} from './winner-key.ts';
import { readBoardByWinnerKey } from './winner-key.ts';
import type {
  BoardScorerModel,
  LinearLayerWeights,
  PathPrecisionEntry,
} from './winner-key-weights.ts';
import { DEFAULT_BOARD_SCORER_MODEL } from './winner-key-weights.ts';

export type FeatureVector = Readonly<Record<string, number>>;

export type LabeledBoardPage = {
  readonly page: ParsedBoardPage;
  /** Ground-truth sitting member name keys (e.g. certified winners or verified roster names). */
  readonly positiveKeys: readonly NameKey[];
};

/**
 * Second-check probability map over candidates on one page.
 * Explicitly non-publishable standalone: must be paired with winner-key-anchored rows via
 * `secondCheckWinnerKeyRows`.
 */
export type SecondCheckScores = {
  readonly kind: 'second_check_scores';
  readonly publishableAlone: false;
  readonly pageUrl: string;
  readonly candidateCount: number;
  readonly scoreFor: (nameKey: NameKey) => number;
  readonly entries: () => readonly {
    readonly shortKey: string;
    readonly score: number;
    readonly name: string;
  }[];
};

export type VerifiedWinnerKeyRow = WinnerKeyRow & {
  readonly secondCheckScore: number;
  readonly verifiedBy: 'winner_key' | 'second_check';
};

export type SecondCheckReadResult = {
  readonly read: WinnerKeyReadResult;
  readonly verifiedRows: readonly VerifiedWinnerKeyRow[];
  readonly droppedBySecondCheck: readonly {
    readonly row: WinnerKeyRow;
    readonly secondCheckScore: number;
  }[];
  readonly threshold: number;
};

export type ScorerEvaluationMetrics = {
  readonly threshold: number;
  readonly pagesEvaluated: number;
  readonly truePositives: number;
  readonly falsePositives: number;
  readonly falseNegatives: number;
  readonly precision: number;
  readonly recall: number;
  readonly f1: number;
};

export type BoardPageScorer = {
  readonly model: BoardScorerModel;
  readonly lexicon: NameLexicon;
  /** Computes per-candidate second-check probabilities (never publishable without a winner key). */
  readonly scorePage: (page: ParsedBoardPage) => SecondCheckScores;
};

const GOV_RE =
  /\b(mayor|council\s*(?:member|man|woman|person|or|president|chair)|councill?or|alder(?:man|men|woman|person)|trustee|commissioner|supervisor|select(?:man|men|woman|person|board)|board member|member|president|vice[- ]?(?:president|mayor|chair)|chair(?:man|woman|person)?|pro[- ]?tem(?:pore)?|freeholder|reeve|burgess|moderator|at[- ]large|ward|district|precinct|position|place|seat|term|expires?|elected)\b/i;

const STRONG_RE =
  /\b(mayor|council\s*(?:member|man|woman|person)|councill?or|alder(?:man|men|woman|person)|trustee|commissioner|supervisor|select(?:man|men|woman|person|board)|pro[- ]?tem(?:pore)?)\b/i;

const OFF_RE =
  /\b(treasurer|assessor|clerk|sheriff|constable|tax collector|auditor|register of deeds|coroner|recorder)\b/i;

const STAFF_RE =
  /\b(manager|director|administrator|attorney|police|chief|engineer|secretary|superintendent|building|inspector|officer|assistant|deputy|coordinator|planner|librarian|zoning|planning|finance|public works|human resources|library|parks?|recreation|water|utility|utilities|foreman|court|judge|fire|code|enforcement|accountant|specialist|technician|consultant|appointed|committee|commission\b|agency|authority|advisory|historical)\b/i;

const BODY_RE =
  /\b(city council|town council|village council|borough council|council|board of (?:trustees|commissioners|supervisors|selectmen|aldermen|directors)|township board|town board|village board|select\s?board|selectmen|commissioners|commission|mayor|elected officials|governing body|aldermen|supervisors|trustees|committee members)\b/i;

const OLD_RE =
  /\b(former|past|previous|history|historical|retired|memor|in honor|19\d\d|candidate|election results|minutes|agenda|posted|news)\b/i;

const OTHER_GOV_RE =
  /\b(state senator|state representative|senate|congress\w*|u\.?\s?s\.? (?:senator|representative|house)|assembly(?:man|woman|member)|legislat\w+|governor|state rep)\b/i;

const OTHER_BOARD_RE =
  /\b(planning|zoning|appeals|board of review|library|parks?|historic\w*|advisory|adjustment|ethics|economic|housing|health|cemetery|recreation|conservation|budget committee|finance committee|school|chamber)\b/i;

const URL_OLD_RE = /histor|former|past|archive/;
const YEAR_RE = /\b(?:19|20)\d\d\b/g;
const PHONE_BOOL_RE = /\(?\d{3}\)?[-. ]\d{3}[-. ]\d{4}/;
const TERM_HINT_RE = /\b(term|expires?|20(2[5-9]|3[0-2]))\b/i;

const COMMON_BLOCK_TAGS: ReadonlySet<string> = new Set([
  'div',
  'p',
  'td',
  'li',
  'h2',
  'h3',
  'h4',
  'th',
]);

type PathLevel = 's1' | 's2' | 's3';
type PathCount = { aligned: number; count: number };

function pathMapKey(family: string, level: PathLevel, signature: string): string {
  return `${family}\u0000${level}\u0000${signature}`;
}

function clip(value: number, lo: number, hi: number): number {
  return value < lo ? lo : value > hi ? hi : value;
}

function sigmoid(z: number): number {
  const c = clip(z, -30, 30);
  return 1 / (1 + Math.exp(-c));
}

function scoreLinearLayer(layer: LinearLayerWeights, features: FeatureVector): number {
  let z = layer.bias;
  for (const [name, value] of Object.entries(features)) {
    const weight = layer.weights[name];
    if (weight !== undefined) {
      z += weight * value;
    }
  }
  return sigmoid(z);
}

/** Solves `A * x = b` via Gaussian elimination with partial pivoting (pure TS, no numpy). */
function solveLinearSystem(
  matrix: readonly (readonly number[])[],
  rhs: readonly number[],
): number[] {
  const n = rhs.length;
  const a: number[][] = matrix.map((row, idx) => [...row, rhs[idx] ?? 0]);

  for (let col = 0; col < n; col += 1) {
    let pivotRow = col;
    let pivotMag = Math.abs(a[col]?.[col] ?? 0);
    for (let row = col + 1; row < n; row += 1) {
      const mag = Math.abs(a[row]?.[col] ?? 0);
      if (mag > pivotMag) {
        pivotMag = mag;
        pivotRow = row;
      }
    }
    if (pivotMag < 1e-12) continue;

    if (pivotRow !== col) {
      const tmp = a[col];
      const swap = a[pivotRow];
      if (tmp !== undefined && swap !== undefined) {
        a[col] = swap;
        a[pivotRow] = tmp;
      }
    }

    const pivot = a[col];
    if (pivot === undefined) continue;
    const diag = pivot[col] ?? 1;
    for (let row = col + 1; row < n; row += 1) {
      const target = a[row];
      if (target === undefined) continue;
      const factor = (target[col] ?? 0) / diag;
      if (factor === 0) continue;
      for (let k = col; k <= n; k += 1) {
        target[k] = (target[k] ?? 0) - factor * (pivot[k] ?? 0);
      }
    }
  }

  const solution = new Array<number>(n).fill(0);
  for (let row = n - 1; row >= 0; row -= 1) {
    const line = a[row];
    if (line === undefined) continue;
    const diag = line[row] ?? 0;
    if (Math.abs(diag) < 1e-12) continue;
    let sum = line[n] ?? 0;
    for (let col = row + 1; col < n; col += 1) {
      sum -= (line[col] ?? 0) * (solution[col] ?? 0);
    }
    solution[row] = sum / diag;
  }
  return solution;
}

/**
 * Fits an L2-regularized logistic regression model using IRLS / Newton-Raphson updates,
 * matching the reference learner without requiring Python or numpy.
 */
export function fitLogisticRegression(
  featureRows: readonly FeatureVector[],
  labels: readonly number[],
  sampleWeights: readonly number[],
  options?: { readonly l2?: number; readonly iterations?: number },
): LinearLayerWeights {
  const l2 = options?.l2 ?? 1.0;
  const iterations = options?.iterations ?? 25;

  const vocab: string[] = [];
  const vocabIndex = new Map<string, number>();
  for (const row of featureRows) {
    for (const key of Object.keys(row)) {
      if (!vocabIndex.has(key)) {
        vocabIndex.set(key, vocab.length);
        vocab.push(key);
      }
    }
  }

  const dim = vocab.length + 1;
  const biasIdx = vocab.length;
  const rowsCount = featureRows.length;

  // Store sparse index/value pairs per row for fast gradient & Hessian accumulation.
  const sparseRows: readonly (readonly [number, number])[][] = featureRows.map((row) => {
    const entries: [number, number][] = [];
    for (const [key, val] of Object.entries(row)) {
      const idx = vocabIndex.get(key);
      if (idx !== undefined && val !== 0) {
        entries.push([idx, val]);
      }
    }
    entries.push([biasIdx, 1]);
    return entries;
  });

  const beta = new Array<number>(dim).fill(0);

  for (let iter = 0; iter < iterations; iter += 1) {
    const grad = new Array<number>(dim).fill(0);
    const hess: number[][] = Array.from({ length: dim }, () => new Array<number>(dim).fill(0));

    for (let j = 0; j < dim; j += 1) {
      const reg = j === biasIdx ? 1e-6 : l2;
      grad[j] = reg * (beta[j] ?? 0);
      const row = hess[j];
      if (row !== undefined) row[j] = reg;
    }

    for (let i = 0; i < rowsCount; i += 1) {
      const entries = sparseRows[i];
      if (entries === undefined) continue;
      let z = 0;
      for (const [col, val] of entries) {
        z += (beta[col] ?? 0) * val;
      }
      const p = sigmoid(z);
      const y = labels[i] ?? 0;
      const w = sampleWeights[i] ?? 1;
      const err = w * (p - y);
      const curv = w * p * (1 - p);

      for (const [c1, v1] of entries) {
        grad[c1] = (grad[c1] ?? 0) + err * v1;
        const hRow = hess[c1];
        if (hRow === undefined) continue;
        for (const [c2, v2] of entries) {
          hRow[c2] = (hRow[c2] ?? 0) + curv * v1 * v2;
        }
      }
    }

    const step = solveLinearSystem(hess, grad);
    let maxStep = 0;
    for (let j = 0; j < dim; j += 1) {
      const delta = step[j] ?? 0;
      beta[j] = (beta[j] ?? 0) - delta;
      if (Math.abs(delta) > maxStep) maxStep = Math.abs(delta);
    }
    if (maxStep < 1e-4) break;
  }

  const weights: Record<string, number> = {};
  for (let j = 0; j < vocab.length; j += 1) {
    const name = vocab[j];
    if (name !== undefined) {
      weights[name] = Number((beta[j] ?? 0).toFixed(4));
    }
  }
  return {
    weights,
    bias: Number((beta[biasIdx] ?? 0).toFixed(4)),
  };
}

function buildPagePathContribution(
  page: ParsedBoardPage,
  positiveMask: readonly boolean[],
): Map<string, PathCount> {
  const local = new Map<string, { aligned: number; total: number }>();
  const levels: readonly PathLevel[] = ['s3', 's2', 's1'];
  const families: readonly string[] = [page.cmsFamily, '*'];

  for (let idx = 0; idx < page.candidates.length; idx += 1) {
    const cand = page.candidates[idx];
    if (cand === undefined) continue;
    const seg = page.segments[cand.segmentIndex];
    if (seg === undefined) continue;
    const isPos = positiveMask[idx] === true ? 1 : 0;

    for (const lv of levels) {
      for (const fam of families) {
        const key = pathMapKey(fam, lv, seg[lv]);
        const prev = local.get(key);
        if (prev === undefined) {
          local.set(key, { aligned: isPos, total: 1 });
        } else {
          prev.aligned += isPos;
          prev.total += 1;
        }
      }
    }
  }

  const out = new Map<string, PathCount>();
  for (const [key, val] of local.entries()) {
    out.set(key, { aligned: val.aligned / val.total, count: 1 });
  }
  return out;
}

function pathMapFromEntries(entries: readonly PathPrecisionEntry[]): Map<string, PathCount> {
  const map = new Map<string, PathCount>();
  for (const [[family, level, sig], alignedSum, pageCount] of entries) {
    map.set(pathMapKey(family, level, sig), { aligned: alignedSum, count: pageCount });
  }
  return map;
}

function makePathPrecisionFn(
  table: ReadonlyMap<string, PathCount>,
  baseRate: number,
  family: string,
  leaveOut?: ReadonlyMap<string, PathCount>,
): (segment: DomSegment) => number {
  const lookups: readonly (readonly [string, PathLevel])[] = [
    [family, 's3'],
    ['*', 's3'],
    [family, 's2'],
    ['*', 's2'],
    [family, 's1'],
    ['*', 's1'],
  ];

  return (segment: DomSegment): number => {
    for (const [fam, lv] of lookups) {
      const k = pathMapKey(fam, lv, segment[lv]);
      const entry = table.get(k);
      if (entry === undefined) continue;
      let aligned = entry.aligned;
      let count = entry.count;
      const ownEntry = leaveOut?.get(k);
      if (ownEntry !== undefined) {
        aligned -= ownEntry.aligned;
        count -= ownEntry.count;
      }
      if (count >= 1.5 || (count >= 1 && lv !== 's3')) {
        const p = (aligned + 2 * baseRate) / (count + 2);
        return Math.log(p / (1 - p)) / 2;
      }
    }
    return 0;
  };
}

/** Extracts pass-1 linear features for every candidate on a parsed board page. */
export function extractCandidateFeatures(
  page: ParsedBoardPage,
  options?: {
    readonly lexicon?: NameLexicon;
    readonly pathPrecision?: (segment: DomSegment) => number;
  },
): readonly FeatureVector[] {
  const lexicon = options?.lexicon ?? DEFAULT_NAME_LEXICON;
  const pathPrecision = options?.pathPrecision;
  const segments = page.segments;
  const candidates = page.candidates;

  const byS3 = new Map<string, number>();
  const nameCounts = new Map<string, number>();
  for (const cand of candidates) {
    const seg = segments[cand.segmentIndex];
    if (seg !== undefined) {
      byS3.set(seg.s3, (byS3.get(seg.s3) ?? 0) + 1);
    }
    const exactKey = `${cand.key[0]}\u0000${cand.key[1]}`;
    nameCounts.set(exactKey, (nameCounts.get(exactKey) ?? 0) + 1);
  }

  const allS3 = new Map<string, number>();
  for (const seg of segments) {
    allS3.set(seg.s3, (allS3.get(seg.s3) ?? 0) + 1);
  }

  const cleanUrl = page.url.toLowerCase().replace(/[^a-z]+/g, ' ');
  const urlOrTitleOld = URL_OLD_RE.test(`${cleanUrl} ${page.title.toLowerCase()}`);
  const titleBody = BODY_RE.test(page.title);
  const urlBody = BODY_RE.test(cleanUrl);

  const segText = (idx: number): string => {
    const seg = segments[idx];
    return seg === undefined ? '' : seg.text.slice(0, 120);
  };

  return candidates.map((cand) => {
    const segIdx = cand.segmentIndex;
    const seg = segments[segIdx];
    const text = seg?.text ?? '';
    const f: Record<string, number> = {};
    const setFlag = (name: string, cond: boolean): void => {
      if (cond) f[name] = 1;
    };

    const hasGiven = lexicon.givenNames.has(cand.key[0]);
    const hasSur = lexicon.surnames.has(cand.key[1]);
    setFlag('given', hasGiven);
    setFlag('sur', hasSur);
    setFlag('both', hasGiven && hasSur);
    setFlag('none', !hasGiven && !hasSur);
    setFlag('ini', cand.key[0].length === 1);

    const rest = `${text.slice(0, cand.charStart)} ${text.slice(cand.charEnd)}`.replace(
      /^[\s,\-–|:;.]+|[\s,\-–|:;.]+$/g,
      '',
    );
    setFlag('whole', rest.length === 0);
    setFlag('r40', rest.length > 0 && rest.length <= 40);
    setFlag('r120', rest.length > 40 && rest.length <= 120);
    setFlag('rlong', rest.length > 120);

    const near = `${text.slice(Math.max(0, cand.charStart - 45), cand.charStart)} ~ ${text.slice(cand.charEnd, cand.charEnd + 45)}`;
    const tagTitles = (prefix: string, snippet: string): void => {
      const strong = STRONG_RE.test(snippet);
      setFlag(`${prefix}S`, strong);
      setFlag(`${prefix}G`, !strong && GOV_RE.test(snippet));
      setFlag(`${prefix}O`, OFF_RE.test(snippet));
      setFlag(`${prefix}T`, STAFF_RE.test(snippet));
      setFlag(`${prefix}X`, OLD_RE.test(snippet));
    };

    tagTitles('n', near);
    const p1 = segText(segIdx - 1);
    const q1 = segText(segIdx + 1);
    const q2 = segText(segIdx + 2);
    const p2 = segText(segIdx - 2);
    tagTitles('p1', p1);
    tagTitles('q1', q1);
    tagTitles('q2', q2);
    tagTitles('p2', p2);

    if (seg !== undefined && seg.tableRow > 0) {
      const rowParts: string[] = [];
      const rowStart = Math.max(0, segIdx - 6);
      const rowEnd = Math.min(segments.length, segIdx + 7);
      for (let j = rowStart; j < rowEnd; j += 1) {
        if (j !== segIdx && segments[j]?.tableRow === seg.tableRow) {
          rowParts.push(segText(j));
        }
      }
      tagTitles('row', rowParts.join(' '));
      setFlag('inrow', true);
    }

    const heading = seg?.heading ?? '';
    setFlag('hB', BODY_RE.test(heading));
    setFlag('hT', STAFF_RE.test(heading));
    setFlag('hO', OFF_RE.test(heading));
    setFlag('hX', OLD_RE.test(heading));
    setFlag('hnone', heading.length === 0);
    setFlag('hP', OTHER_BOARD_RE.test(heading));
    setFlag('nP', OTHER_BOARD_RE.test(`${near} ${q1}`));
    setFlag('nOG', OTHER_GOV_RE.test(`${near} ${p1} ${q1}`));
    setFlag('hOG', OTHER_GOV_RE.test(heading));

    setFlag('old', urlOrTitleOld);
    const yearMatches = text.match(YEAR_RE);
    setFlag('yrs', (yearMatches?.length ?? 0) > 3);
    const posRatio = segIdx / Math.max(1, segments.length);
    setFlag('top', posRatio < 0.25);
    setFlag('end', posRatio > 0.8);
    setFlag('tB', titleBody);
    setFlag('uB', urlBody);

    if (seg !== undefined) {
      setFlag(`hd_${seg.headingTag ?? 'None'}`, true);
      setFlag(`inn_${seg.inlineTag}`, true);
      const blockKey = COMMON_BLOCK_TAGS.has(seg.blockTag) ? seg.blockTag : 'o';
      setFlag(`blk_${blockKey}`, true);
      setFlag(`fl_${seg.region}`, true);

      const repCount = byS3.get(seg.s3) ?? 0;
      setFlag('rep1', repCount === 1);
      setFlag('rep2', repCount === 2);
      setFlag('rep3_9', repCount >= 3 && repCount <= 9);
      setFlag('rep10_20', repCount >= 10 && repCount <= 20);
      setFlag('rep20p', repCount > 20);

      const purity = repCount / Math.max(1, allS3.get(seg.s3) ?? 1);
      if (purity !== 0) f.pur = purity;
      setFlag('purhi', purity > 0.7 && repCount >= 3 && repCount <= 12);

      let hasMail = false;
      const mailEnd = Math.min(segments.length, segIdx + 5);
      for (let j = segIdx; j < mailEnd; j += 1) {
        if (segments[j]?.hasMailto === true) {
          hasMail = true;
          break;
        }
      }
      setFlag('mail', hasMail);
      setFlag('img', seg.hasImage);

      const phoneWindow: string[] = [];
      for (let j = segIdx; j < segIdx + 5; j += 1) phoneWindow.push(segText(j));
      setFlag('phone', PHONE_BOOL_RE.test(phoneWindow.join(' ')));

      const exactKey = `${cand.key[0]}\u0000${cand.key[1]}`;
      setFlag('dup', (nameCounts.get(exactKey) ?? 0) > 1);

      const termWindow: string[] = [];
      for (let j = segIdx; j < segIdx + 4; j += 1) termWindow.push(segText(j));
      setFlag('term', TERM_HINT_RE.test(termWindow.join(' ')));

      if (pathPrecision !== undefined) {
        const sigVal = pathPrecision(seg);
        if (sigVal !== 0) f.sig = sigVal;
      }
    }

    return f;
  });
}

function buildSecondPassFeatures(
  page: ParsedBoardPage,
  pass1Probs: readonly number[],
): readonly FeatureVector[] {
  const byGroup = new Map<string, number[]>();
  let totalProb = 0;
  let maxProb = 0;

  for (let i = 0; i < page.candidates.length; i += 1) {
    const cand = page.candidates[i];
    if (cand === undefined) continue;
    const p = pass1Probs[i] ?? 0;
    totalProb += p;
    if (p > maxProb) maxProb = p;
    const sig = page.segments[cand.segmentIndex]?.s3 ?? '';
    let list = byGroup.get(sig);
    if (list === undefined) {
      list = [];
      byGroup.set(sig, list);
    }
    list.push(p);
  }

  const groupSums = new Map<string, number>();
  for (const [sig, list] of byGroup.entries()) {
    groupSums.set(
      sig,
      list.reduce((acc, v) => acc + v, 0),
    );
  }
  const rankedSigs = [...groupSums.keys()].sort(
    (a, b) => (groupSums.get(b) ?? 0) - (groupSums.get(a) ?? 0),
  );
  const rankBySig = new Map<string, number>();
  rankedSigs.forEach((sig, rank) => rankBySig.set(sig, rank));

  return page.candidates.map((cand, idx) => {
    const q = pass1Probs[idx] ?? 0;
    const sig = page.segments[cand.segmentIndex]?.s3 ?? '';
    const group = byGroup.get(sig) ?? [q];
    const groupSum = groupSums.get(sig) ?? q;
    const n = group.length;
    const otherMean = n > 1 ? (groupSum - q) / (n - 1) : 0;
    const logit = Math.log(Math.max(q, 1e-6) / Math.max(1 - q, 1e-6));
    const rank = rankBySig.get(sig) ?? 99;

    const features: Record<string, number> = {
      lq: logit,
      oth: otherMean,
      alone: n === 1 ? 1 : 0,
      sum: Math.min(groupSum, 12) / 6,
      r0: rank === 0 ? 1 : 0,
      r1: rank === 1 ? 1 : 0,
      gap: maxProb - q,
      exp: Math.min(totalProb, 20) / 10,
      strongpeer: otherMean > 0.6 && n >= 3 ? 1 : 0,
    };
    return features;
  });
}

/** Instantiates a two-pass second-check scorer from a serialized `BoardScorerModel`. */
export function createBoardPageScorer(
  model: BoardScorerModel = DEFAULT_BOARD_SCORER_MODEL,
  lexicon: NameLexicon = DEFAULT_NAME_LEXICON,
): BoardPageScorer {
  const pathTable = pathMapFromEntries(model.paths);

  const scorePage = (page: ParsedBoardPage): SecondCheckScores => {
    const bestByShortKey = new Map<string, { readonly score: number; readonly name: string }>();

    if (page.candidates.length > 0) {
      const pathFn = makePathPrecisionFn(pathTable, model.baseRate, page.cmsFamily);
      const pass1Features = extractCandidateFeatures(page, { lexicon, pathPrecision: pathFn });
      const pass1Probs = pass1Features.map((fv) => scoreLinearLayer(model.pass1, fv));
      const pass2Features = buildSecondPassFeatures(page, pass1Probs);
      const pass2Probs = pass2Features.map((fv) => scoreLinearLayer(model.pass2, fv));

      for (let i = 0; i < page.candidates.length; i += 1) {
        const cand = page.candidates[i];
        const score = pass2Probs[i] ?? 0;
        if (cand === undefined) continue;
        const sk = shortPersonKey(cand.key);
        const prev = bestByShortKey.get(sk);
        if (prev === undefined || score > prev.score) {
          bestByShortKey.set(sk, { score, name: cand.name });
        }
      }
    }

    return {
      kind: 'second_check_scores',
      publishableAlone: false,
      pageUrl: page.url,
      candidateCount: page.candidates.length,
      scoreFor: (nameKey: NameKey): number =>
        bestByShortKey.get(shortPersonKey(nameKey))?.score ?? 0,
      entries: () =>
        [...bestByShortKey.entries()].map(([shortKey, value]) => ({
          shortKey,
          score: value.score,
          name: value.name,
        })),
    };
  };

  return { model, lexicon, scorePage };
}

/**
 * Re-fits the two-pass linear scorer on labeled pages using 4-fold out-of-fold pass-1 scoring
 * so pass-2 weights learn from honest predictions. Intended for retraining on verified held-out
 * labels; the resulting scorer is still restricted to second-checking winner-key rows.
 */
export function fitBoardPageScorer(
  labeledPages: readonly LabeledBoardPage[],
  options?: {
    readonly lexicon?: NameLexicon;
    readonly l2?: number;
    readonly iterations?: number;
    readonly minPathPages?: number;
  },
): BoardPageScorer {
  const lexicon = options?.lexicon ?? DEFAULT_NAME_LEXICON;
  const minPathPages = options?.minPathPages ?? 2;

  const positiveMasks: boolean[][] = [];
  const ownTables: Map<string, PathCount>[] = [];
  const globalTable = new Map<string, PathCount>();

  let totalCandidates = 0;
  let totalPositives = 0;

  for (const item of labeledPages) {
    const mask = item.page.candidates.map(
      (cand) => matchNameKey(cand.key, item.positiveKeys) !== null,
    );
    positiveMasks.push(mask);
    totalCandidates += mask.length;
    for (const pos of mask) {
      if (pos) totalPositives += 1;
    }

    const own = buildPagePathContribution(item.page, mask);
    ownTables.push(own);
    for (const [key, contrib] of own.entries()) {
      const acc = globalTable.get(key);
      if (acc === undefined) {
        globalTable.set(key, { aligned: contrib.aligned, count: contrib.count });
      } else {
        acc.aligned += contrib.aligned;
        acc.count += contrib.count;
      }
    }
  }

  const baseRate = totalPositives / Math.max(1, totalCandidates);

  const perPagePass1Features: (readonly FeatureVector[])[] = [];
  const allX1: FeatureVector[] = [];
  const allY: number[] = [];
  const allW: number[] = [];

  for (let i = 0; i < labeledPages.length; i += 1) {
    const item = labeledPages[i];
    const mask = positiveMasks[i];
    const own = ownTables[i];
    if (item === undefined || mask === undefined || own === undefined) continue;

    const pathFn = makePathPrecisionFn(globalTable, baseRate, item.page.cmsFamily, own);
    const feats = extractCandidateFeatures(item.page, { lexicon, pathPrecision: pathFn });
    perPagePass1Features.push(feats);
    const pageWeight = Math.min(1, 40 / Math.max(1, feats.length));
    for (let j = 0; j < feats.length; j += 1) {
      const fv = feats[j];
      if (fv !== undefined) {
        allX1.push(fv);
        allY.push(mask[j] === true ? 1 : 0);
        allW.push(pageWeight);
      }
    }
  }

  // 4-fold out-of-fold pass-1 predictions for honest pass-2 training.
  const folds = 4;
  const oofPass1: number[][] = labeledPages.map((item) =>
    new Array<number>(item.page.candidates.length).fill(0),
  );
  for (let fold = 0; fold < folds; fold += 1) {
    let trainIndices = labeledPages.map((_, idx) => idx).filter((idx) => idx % folds !== fold);
    let testIndices = labeledPages.map((_, idx) => idx).filter((idx) => idx % folds === fold);
    if (trainIndices.length < folds) {
      trainIndices = labeledPages.map((_, idx) => idx);
      testIndices = trainIndices;
    }

    const trX: FeatureVector[] = [];
    const trY: number[] = [];
    const trW: number[] = [];
    for (const idx of trainIndices) {
      const feats = perPagePass1Features[idx];
      const mask = positiveMasks[idx];
      if (feats === undefined || mask === undefined) continue;
      const pageWeight = Math.min(1, 40 / Math.max(1, feats.length));
      for (let j = 0; j < feats.length; j += 1) {
        const fv = feats[j];
        if (fv !== undefined) {
          trX.push(fv);
          trY.push(mask[j] === true ? 1 : 0);
          trW.push(pageWeight);
        }
      }
    }

    const foldModel = fitLogisticRegression(trX, trY, trW, options);
    for (const idx of testIndices) {
      const feats = perPagePass1Features[idx];
      if (feats !== undefined) {
        oofPass1[idx] = feats.map((fv) => scoreLinearLayer(foldModel, fv));
      }
    }
  }

  const pass1 = fitLogisticRegression(allX1, allY, allW, options);

  const allX2: FeatureVector[] = [];
  for (let i = 0; i < labeledPages.length; i += 1) {
    const item = labeledPages[i];
    const probs = oofPass1[i];
    if (item === undefined || probs === undefined) continue;
    const p2Feats = buildSecondPassFeatures(item.page, probs);
    for (const fv of p2Feats) allX2.push(fv);
  }
  const pass2 = fitLogisticRegression(allX2, allY, allW, options);

  const paths: PathPrecisionEntry[] = [];
  for (const [encoded, val] of globalTable.entries()) {
    if (val.count < minPathPages) continue;
    const [family, level, signature] = encoded.split('\u0000');
    if (
      family !== undefined &&
      (level === 's1' || level === 's2' || level === 's3') &&
      signature !== undefined
    ) {
      paths.push([[family, level, signature], Number(val.aligned.toFixed(3)), val.count]);
    }
  }

  return createBoardPageScorer({ baseRate, pass1, pass2, paths }, lexicon);
}

/** Evaluates a fitted scorer on held-out labeled pages at a chosen score threshold. */
export function evaluateBoardPageScorer(
  scorer: BoardPageScorer,
  heldOutPages: readonly LabeledBoardPage[],
  threshold = 0.3,
): ScorerEvaluationMetrics {
  let tp = 0;
  let fp = 0;
  let fn = 0;

  for (const item of heldOutPages) {
    const scores = scorer.scorePage(item.page);
    const predicted = scores.entries().filter((entry) => entry.score >= threshold);
    const matchedTruth = new Set<number>();

    for (const pred of predicted) {
      const [firstInit, surname] = pred.shortKey.split(':');
      const hitIdx = matchNameKey([firstInit ?? '', surname ?? ''], item.positiveKeys);
      if (hitIdx !== null) {
        if (!matchedTruth.has(hitIdx)) {
          matchedTruth.add(hitIdx);
          tp += 1;
        }
      } else {
        fp += 1;
      }
    }
    fn += item.positiveKeys.length - matchedTruth.size;
  }

  const precision = tp + fp === 0 ? 0 : tp / (tp + fp);
  const recall = tp + fn === 0 ? 0 : tp / (tp + fn);
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);

  return {
    threshold,
    pagesEvaluated: heldOutPages.length,
    truePositives: tp,
    falsePositives: fp,
    falseNegatives: fn,
    precision: Number(precision.toFixed(4)),
    recall: Number(recall.toFixed(4)),
    f1: Number(f1.toFixed(4)),
  };
}

/**
 * Second-check filter: keeps a winner-key row only if it is itself a matched certified winner OR
 * the learned second-check scorer scores it at least `threshold` (default `0.3`).
 *
 * Runtime safety invariant: if `rows` contains NO matched certified winner key, returns `[]` so
 * the scorer can never be misused to publish rows without a winner anchor.
 */
export function secondCheckWinnerKeyRows(
  rows: readonly WinnerKeyRow[],
  scores: SecondCheckScores,
  threshold = 0.3,
): {
  readonly kept: readonly VerifiedWinnerKeyRow[];
  readonly dropped: readonly { readonly row: WinnerKeyRow; readonly secondCheckScore: number }[];
} {
  const hasWinnerAnchor = rows.some((row) => row.matchedWinner !== null);
  if (!hasWinnerAnchor) {
    return {
      kept: [],
      dropped: rows.map((row) => ({
        row,
        secondCheckScore: scores.scoreFor(row.nameKey),
      })),
    };
  }

  const kept: VerifiedWinnerKeyRow[] = [];
  const dropped: { readonly row: WinnerKeyRow; readonly secondCheckScore: number }[] = [];

  for (const row of rows) {
    const secondCheckScore = Number(scores.scoreFor(row.nameKey).toFixed(4));
    if (row.matchedWinner !== null) {
      kept.push({ ...row, secondCheckScore, verifiedBy: 'winner_key' });
    } else if (secondCheckScore >= threshold) {
      kept.push({ ...row, secondCheckScore, verifiedBy: 'second_check' });
    } else {
      dropped.push({ row, secondCheckScore });
    }
  }

  return { kept, dropped };
}

/**
 * End-to-end helper: runs the Winner-Keyed Board Page Reader and applies the learned second-check
 * filter (`score >= 0.3` default) to eliminate stray non-member noise rows.
 */
export function readAndSecondCheckBoard(
  input: BuildBoardPageInput | ParsedBoardPage,
  options?: {
    readonly scorer?: BoardPageScorer;
    readonly threshold?: number;
    readonly lexicon?: NameLexicon;
    readonly allowNewsPages?: boolean;
  },
): SecondCheckReadResult {
  const threshold = options?.threshold ?? 0.3;
  const scorer =
    options?.scorer ??
    createBoardPageScorer(DEFAULT_BOARD_SCORER_MODEL, options?.lexicon ?? DEFAULT_NAME_LEXICON);
  const read = readBoardByWinnerKey(input, {
    ...(options?.lexicon !== undefined ? { lexicon: options.lexicon } : {}),
    ...(options?.allowNewsPages !== undefined ? { allowNewsPages: options.allowNewsPages } : {}),
  });

  if (read.status !== 'ok' || read.rows.length === 0) {
    return {
      read,
      verifiedRows: [],
      droppedBySecondCheck: [],
      threshold,
    };
  }

  const scores = scorer.scorePage(read.page);
  const { kept, dropped } = secondCheckWinnerKeyRows(read.rows, scores, threshold);
  return {
    read,
    verifiedRows: kept,
    droppedBySecondCheck: dropped,
    threshold,
  };
}

/** Convenience helper to score a parsed page using the default pre-fitted model. */
export function scoreBoardPageForSecondCheck(
  page: ParsedBoardPage,
  scorer?: BoardPageScorer,
): SecondCheckScores {
  return (scorer ?? createBoardPageScorer()).scorePage(page);
}
