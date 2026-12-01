import { FormViewSchema } from '@citizenrun/shared';
import { z } from 'zod';

import type { FillableForm, FormFillValues, PdfFillOutcome, PdfModule } from '@/platform/pdf';

// The harness of the PDF filling spike (D-100 row 18, D-657): times PM-pdf's fill on the forms a local manifest
// names. It fills invented values only and reads a manifest only from the machine running it.

export type SpikeLabel = 'acroform' | 'protected' | 'xfa_hybrid';

export type PdfSpikeManifest = {
  forms: readonly {
    label: SpikeLabel;
    state: string;
    form: FillableForm;
    copies: readonly number[];
  }[];
};

/** http: URLs on localhost, 127.0.0.1 or 10.0.2.2 (the emulator's name for the Mac), any port; nothing else. */
const LOCAL_URL = /^http:\/\/(?:localhost|127\.0\.0\.1|10\.0\.2\.2)(?::\d{1,5})?(?:[/?#]\S*)?$/;

export function spikeUrlAllowed(url: string): boolean {
  return LOCAL_URL.test(url);
}

const SpikeFormSchema = FormViewSchema.pick({
  id: true,
  title: true,
  sha256: true,
  file: true,
  sheetsToPrint: true,
}).extend({
  fieldMap: FormViewSchema.shape.fieldMap.unwrap(),
});

export const PdfSpikeManifestSchema: z.ZodType<PdfSpikeManifest> = z.object({
  forms: z
    .array(
      z.object({
        label: z.enum(['acroform', 'protected', 'xfa_hybrid']),
        state: z.string().min(1),
        form: SpikeFormSchema.refine((form) => spikeUrlAllowed(form.file.url)),
        copies: z.array(z.int().min(1).max(50)).min(1).max(3),
      }),
    )
    .min(1)
    .max(3)
    .refine((forms) => new Set(forms.map((entry) => entry.label)).size === forms.length),
});

export async function loadSpikeManifest(
  url: string,
): Promise<
  { kind: 'loaded'; manifest: PdfSpikeManifest } | { kind: 'refused' } | { kind: 'failed' }
> {
  if (!spikeUrlAllowed(url)) {
    return { kind: 'refused' };
  }
  try {
    const res = await fetch(url, { credentials: 'omit' });
    if (!res.ok) {
      return { kind: 'failed' };
    }
    const parsed = PdfSpikeManifestSchema.safeParse(await res.json());
    return parsed.success ? { kind: 'loaded', manifest: parsed.data } : { kind: 'failed' };
  } catch {
    return { kind: 'failed' };
  }
}

/** Invented details: no real person's. */
export const SPIKE_VALUES: FormFillValues = {
  name: 'Dana Okafor',
  address: '100 Fixture Street, Alder, ZZ 00000',
  office: 'County Treasurer',
  district: 'Fixture District 4',
  election_date: '2027-11-02',
  party: null,
};

/** The same with a name outside WinAnsi, so the bundled Noto Sans path runs. */
export const SPIKE_VALUES_WIDE: FormFillValues = { ...SPIKE_VALUES, name: 'Đặng Fixture' };

export const SPIKE_RUNS = 5;

export const SPIKE_PACKET_NOTICE =
  'Prepared from official forms on Nov 16, 2026. Confirm with your election office before filing.';

export type PdfSpikeRun = {
  label: SpikeLabel;
  copies: number;
  values: 'winansi' | 'wide';
  run: number;
  outcome: PdfFillOutcome['kind'];
  ms: number;
  byteLength: number | null;
};

type Series = {
  label: SpikeLabel;
  form: FillableForm;
  copies: number;
  values: 'winansi' | 'wide';
};

function seriesOf(manifest: PdfSpikeManifest): Series[] {
  const series: Series[] = [];
  for (const entry of manifest.forms) {
    for (const copies of entry.copies) {
      series.push({ label: entry.label, form: entry.form, copies, values: 'winansi' });
    }
  }
  const plain = manifest.forms.find((entry) => entry.label === 'acroform');
  if (plain !== undefined) {
    series.push({ label: plain.label, form: plain.form, copies: 1, values: 'wide' });
  }
  return series;
}

/**
 * Fills each series SPIKE_RUNS times and discards each document at once, except the last one of a
 * series with more than one copy, which stays for its page count.
 */
export async function runPdfSpike(
  manifest: PdfSpikeManifest,
  deps: { pdf: PdfModule; now: () => number; onProgress: (done: number, total: number) => void },
): Promise<PdfSpikeRun[]> {
  const series = seriesOf(manifest);
  const total = series.length * SPIKE_RUNS;
  const runs: PdfSpikeRun[] = [];
  for (const { label, form, copies, values } of series) {
    for (let run = 1; run <= SPIKE_RUNS; run += 1) {
      const start = deps.now();
      const outcome = await deps.pdf.fill(
        form,
        values === 'wide' ? SPIKE_VALUES_WIDE : SPIKE_VALUES,
        { copies, packetNotice: SPIKE_PACKET_NOTICE },
      );
      const ms = Math.round(deps.now() - start);
      const document = outcome.kind === 'filled' ? outcome.document : null;
      if (document !== null && !(copies > 1 && run === SPIKE_RUNS)) {
        deps.pdf.discard(document);
      }
      runs.push({
        label,
        copies,
        values,
        run,
        outcome: outcome.kind,
        ms,
        byteLength: document === null ? null : document.byteLength,
      });
      deps.onProgress(runs.length, total);
    }
  }
  return runs;
}

export type PdfSpikeSummary = {
  label: SpikeLabel;
  copies: number;
  values: 'winansi' | 'wide';
  coldMs: number;
  warmMedianMs: number | null;
  outcomes: readonly string[];
};

function median(values: readonly number[]): number | null {
  if (values.length === 0) {
    return null;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle] ?? 0;
  if (sorted.length % 2 === 1) {
    return upper;
  }
  return ((sorted[middle - 1] ?? 0) + upper) / 2;
}

/** Per series: run 1 is the cold figure; the median of the later runs that filled is the warm one. */
export function summarise(runs: readonly PdfSpikeRun[]): PdfSpikeSummary[] {
  const groups = new Map<string, PdfSpikeRun[]>();
  for (const run of runs) {
    const key = `${run.label}|${String(run.copies)}|${run.values}`;
    const group = groups.get(key);
    if (group === undefined) {
      groups.set(key, [run]);
    } else {
      group.push(run);
    }
  }
  const summaries: PdfSpikeSummary[] = [];
  for (const group of groups.values()) {
    const first = group[0];
    if (first === undefined) {
      continue;
    }
    const ordered = [...group].sort((a, b) => a.run - b.run);
    const warm = ordered
      .filter((run) => run.run > 1 && run.outcome === 'filled')
      .map((run) => run.ms);
    summaries.push({
      label: first.label,
      copies: first.copies,
      values: first.values,
      coldMs: ordered[0]?.ms ?? first.ms,
      warmMedianMs: median(warm),
      outcomes: ordered.map((run) => run.outcome),
    });
  }
  return summaries;
}

/** The typical form is the plain AcroForm with copies 1 and WinAnsi values; under two seconds means a warm median below 2,000 ms. Both null when no acroform series exists or none of its warm runs filled. */
export function typicalVerdict(summaries: readonly PdfSpikeSummary[]): {
  warmMedianMs: number | null;
  underTwoSeconds: boolean | null;
} {
  const typical = summaries.find(
    (summary) =>
      summary.label === 'acroform' && summary.copies === 1 && summary.values === 'winansi',
  );
  if (typical === undefined || typical.warmMedianMs === null) {
    return { warmMedianMs: null, underTwoSeconds: null };
  }
  return { warmMedianMs: typical.warmMedianMs, underTwoSeconds: typical.warmMedianMs < 2000 };
}
