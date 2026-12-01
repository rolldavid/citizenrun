import { afterEach, describe, expect, it, vi } from 'vitest';

import { pdf } from '@/platform/pdf';
import type { FillableForm } from '@/platform/pdf';
import { pdfFake } from '@/test/platform/pdf';

import {
  PdfSpikeManifestSchema,
  SPIKE_PACKET_NOTICE,
  SPIKE_RUNS,
  loadSpikeManifest,
  runPdfSpike,
  spikeUrlAllowed,
  summarise,
  typicalVerdict,
} from './pdf-spike';
import type { PdfSpikeManifest, PdfSpikeRun, SpikeLabel } from './pdf-spike';

const SHA = 'a'.repeat(64);

function fixtureForm(id: string, url = `http://localhost:8099/${SHA}.pdf`): FillableForm {
  return {
    id,
    title: 'Fixture Declaration of Candidacy',
    sha256: SHA,
    file: { key: `civic/forms/${SHA}.pdf`, url },
    sheetsToPrint: null,
    fieldMap: {
      fields: [
        {
          pdfName: 'fixture_name',
          type: 'text',
          source: 'name',
          optionValue: null,
          maxLength: 40,
          note: null,
        },
      ],
      neverFill: [],
      flatten: false,
      rowsPerSheet: null,
    },
  };
}

const IDS: Record<SpikeLabel, string> = {
  acroform: '0195d2c4-0000-7000-8000-0000000000a1',
  protected: '0195d2c4-0000-7000-8000-0000000000a2',
  xfa_hybrid: '0195d2c4-0000-7000-8000-0000000000a3',
};

function entry(label: SpikeLabel, copies: number[]) {
  return { label, state: 'ZZ', form: fixtureForm(IDS[label]), copies };
}

/** A clock that moves 100 ms on every reading. */
function fakeClock(): () => number {
  let now = 0;
  return () => {
    now += 100;
    return now;
  };
}

function run(
  label: SpikeLabel,
  number: number,
  ms: number,
  outcome: PdfSpikeRun['outcome'] = 'filled',
): PdfSpikeRun {
  return { label, copies: 1, values: 'winansi', run: number, outcome, ms, byteLength: null };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the pdf spike', () => {
  it('only local manifests are read', async () => {
    for (const url of [
      'http://10.0.2.2:8099/m.json',
      'http://localhost:8099/m.json',
      'http://127.0.0.1:1/x',
    ]) {
      expect(spikeUrlAllowed(url)).toBe(true);
    }
    const refused = [
      'https://localhost/m.json',
      'http://example.test/m.json',
      'javascript:alert(1)',
      'file:///m.json',
      'http://localhost.example.test/m.json',
      'http://localhost@example.test/m.json',
    ];
    for (const url of refused) {
      expect(spikeUrlAllowed(url)).toBe(false);
    }
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    for (const url of refused) {
      await expect(loadSpikeManifest(url)).resolves.toEqual({ kind: 'refused' });
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('a manifest is read once, without credentials', async () => {
    const manifest = { forms: [entry('acroform', [1, 7])] };
    const fetchSpy = vi.fn((_url: string, _init?: RequestInit) =>
      Promise.resolve(Response.json(manifest)),
    );
    vi.stubGlobal('fetch', fetchSpy);
    const answer = await loadSpikeManifest('http://localhost:8099/manifest-web.json');
    expect(answer).toEqual({ kind: 'loaded', manifest });
    expect(fetchSpy).toHaveBeenCalledWith('http://localhost:8099/manifest-web.json', {
      credentials: 'omit',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(new Response(null, { status: 404 }))),
    );
    await expect(loadSpikeManifest('http://localhost:8099/m.json')).resolves.toEqual({
      kind: 'failed',
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('fixture network failure'))),
    );
    await expect(loadSpikeManifest('http://localhost:8099/m.json')).resolves.toEqual({
      kind: 'failed',
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(Response.json({ forms: [] }))),
    );
    await expect(loadSpikeManifest('http://localhost:8099/m.json')).resolves.toEqual({
      kind: 'failed',
    });
  });

  it('a form on another host is refused', () => {
    const manifest = {
      forms: [
        { ...entry('acroform', [1]), form: fixtureForm(IDS.acroform, 'http://example.test/x.pdf') },
      ],
    };
    expect(PdfSpikeManifestSchema.safeParse(manifest).success).toBe(false);
    const linkOnly = {
      forms: [
        { ...entry('acroform', [1]), form: { ...fixtureForm(IDS.acroform), fieldMap: null } },
      ],
    };
    expect(PdfSpikeManifestSchema.safeParse(linkOnly).success).toBe(false);
  });

  it('one to three distinct forms', () => {
    expect(PdfSpikeManifestSchema.safeParse({ forms: [] }).success).toBe(false);
    const four = {
      forms: [
        entry('acroform', [1]),
        entry('protected', [1]),
        entry('xfa_hybrid', [1]),
        entry('acroform', [1]),
      ],
    };
    expect(PdfSpikeManifestSchema.safeParse(four).success).toBe(false);
    const twice = { forms: [entry('acroform', [1]), entry('acroform', [7])] };
    expect(PdfSpikeManifestSchema.safeParse(twice).success).toBe(false);
    expect(PdfSpikeManifestSchema.safeParse({ forms: [entry('protected', [1])] }).success).toBe(
      true,
    );
    for (const copies of [[], [0], [51], [1.5], [1, 2, 3, 4]]) {
      expect(
        PdfSpikeManifestSchema.safeParse({ forms: [entry('protected', copies)] }).success,
      ).toBe(false);
    }
  });

  it('the run plan', async () => {
    const manifest: PdfSpikeManifest = {
      forms: [entry('acroform', [1, 7]), entry('protected', [1]), entry('xfa_hybrid', [1])],
    };
    const progress: [number, number][] = [];
    const runs = await runPdfSpike(manifest, {
      pdf,
      now: fakeClock(),
      onProgress: (done, total) => progress.push([done, total]),
    });

    const fills = pdfFake.calls.filter((call) => call.op === 'fill');
    expect(fills).toHaveLength(25);
    const expected = [
      ...Array.from({ length: SPIKE_RUNS }, () => [IDS.acroform, 1]),
      ...Array.from({ length: SPIKE_RUNS }, () => [IDS.acroform, 7]),
      ...Array.from({ length: SPIKE_RUNS }, () => [IDS.protected, 1]),
      ...Array.from({ length: SPIKE_RUNS }, () => [IDS.xfa_hybrid, 1]),
      ...Array.from({ length: SPIKE_RUNS }, () => [IDS.acroform, 1]),
    ];
    expect(fills.map((call) => [call.formId, call.copies])).toEqual(expected);
    // every value of the invented details is filled; the party is left blank
    for (const call of fills) {
      expect(call.sources).toEqual(['name', 'address', 'office', 'district', 'election_date']);
    }
    expect(pdfFake.calls.filter((call) => call.op === 'discard')).toHaveLength(24);
    expect(progress).toHaveLength(25);
    expect(progress[0]).toEqual([1, 25]);
    expect(progress[24]).toEqual([25, 25]);

    expect(runs.map((r) => r.values)).toEqual([
      ...Array.from({ length: 20 }, () => 'winansi'),
      ...Array.from({ length: 5 }, () => 'wide'),
    ]);
    expect(runs.every((r) => r.ms === 100 && r.outcome === 'filled' && r.byteLength === 1)).toBe(
      true,
    );
    expect(runs.slice(0, 5).map((r) => r.run)).toEqual([1, 2, 3, 4, 5]);
  });

  it('the packet line and the wide name reach the module', async () => {
    const fill = vi.spyOn(pdf, 'fill');
    await runPdfSpike(
      { forms: [entry('acroform', [1])] },
      { pdf, now: fakeClock(), onProgress: () => undefined },
    );
    expect(fill).toHaveBeenCalledTimes(10);
    for (const call of fill.mock.calls) {
      expect(call[2]).toEqual({ copies: 1, packetNotice: SPIKE_PACKET_NOTICE });
    }
    expect(fill.mock.calls[0]?.[1].name).toBe('Dana Okafor');
    expect(fill.mock.calls[9]?.[1].name).toBe('Đặng Fixture');
    fill.mockRestore();
  });

  it('fewer candidates', async () => {
    const manifest: PdfSpikeManifest = {
      forms: [entry('protected', [1, 7]), entry('xfa_hybrid', [1])],
    };
    const runs = await runPdfSpike(manifest, {
      pdf,
      now: fakeClock(),
      onProgress: () => undefined,
    });
    expect(pdfFake.calls.filter((call) => call.op === 'fill')).toHaveLength(15);
    expect(runs.some((r) => r.values === 'wide')).toBe(false);
    expect(pdfFake.calls.filter((call) => call.op === 'discard')).toHaveLength(14);
    expect(typicalVerdict(summarise(runs))).toEqual({ warmMedianMs: null, underTwoSeconds: null });
  });

  it('a failed fill keeps nothing to discard', async () => {
    pdfFake.scriptFill({ kind: 'changed' });
    const runs = await runPdfSpike(
      { forms: [entry('acroform', [1])] },
      { pdf, now: fakeClock(), onProgress: () => undefined },
    );
    expect(runs.every((r) => r.outcome === 'changed' && r.byteLength === null)).toBe(true);
    expect(pdfFake.calls.filter((call) => call.op === 'discard')).toEqual([]);
  });

  it('medians', () => {
    const series = [900, 300, 500, 400, 600].map((ms, index) => run('acroform', index + 1, ms));
    const [summary] = summarise(series);
    expect(summary).toMatchObject({
      label: 'acroform',
      copies: 1,
      values: 'winansi',
      coldMs: 900,
      warmMedianMs: 450,
    });
    expect(summary?.outcomes).toEqual(['filled', 'filled', 'filled', 'filled', 'filled']);

    const failed = [1, 2, 3, 4, 5].map((number) => run('protected', number, 100, 'failed'));
    expect(summarise(failed)[0]?.warmMedianMs).toBeNull();

    // runs that did not fill are left out of the warm median
    const mixed = [
      run('xfa_hybrid', 1, 900),
      run('xfa_hybrid', 2, 300),
      run('xfa_hybrid', 3, 5000, 'failed'),
      run('xfa_hybrid', 4, 500),
      run('xfa_hybrid', 5, 400),
    ];
    expect(summarise(mixed)[0]?.warmMedianMs).toBe(400);
  });

  it('the two-second line', () => {
    const at = (warm: number) =>
      typicalVerdict(
        summarise(
          [1, 2, 3, 4, 5].map((number) => run('acroform', number, number === 1 ? 3000 : warm)),
        ),
      );
    expect(at(1999)).toEqual({ warmMedianMs: 1999, underTwoSeconds: true });
    expect(at(2000)).toEqual({ warmMedianMs: 2000, underTwoSeconds: false });
  });
});
