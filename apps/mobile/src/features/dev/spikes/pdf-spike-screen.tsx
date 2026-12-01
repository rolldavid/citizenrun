import { useCallback, useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { pdf } from '@/platform/pdf';
import type { PdfDocumentHandle, PdfModule } from '@/platform/pdf';
import { Button } from '@/ui/components/button';
import { Notice } from '@/ui/components/notice';
import { Rule } from '@/ui/components/rule';
import { Screen } from '@/ui/components/screen';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import {
  SPIKE_RUNS,
  loadSpikeManifest,
  runPdfSpike,
  spikeUrlAllowed,
  summarise,
  typicalVerdict,
} from './pdf-spike';
import type { PdfSpikeManifest, PdfSpikeRun, PdfSpikeSummary } from './pdf-spike';

const BODY: ViewStyle = { gap: space.x4, paddingVertical: space.x4 };
const GROUP: ViewStyle = { gap: space.x2 };
const ACTIONS: ViewStyle = { flexDirection: 'row', flexWrap: 'wrap', gap: space.x3 };

/** A document the run kept for its page count, with what it was filled for. */
type KeptDocument = { document: PdfDocumentHandle; title: string; copies: number };

type SpikeState =
  | { kind: 'loading' }
  | { kind: 'failed' }
  | { kind: 'loaded'; manifest: PdfSpikeManifest }
  | { kind: 'running'; manifest: PdfSpikeManifest; done: number; total: number }
  | { kind: 'done'; runs: PdfSpikeRun[]; kept: KeptDocument[] };

/** The module, noting each filled document until it is discarded, so the screen knows what was kept. */
function tracking(kept: Map<string, KeptDocument>): PdfModule {
  return {
    rememberSupported: pdf.rememberSupported,
    outputs: pdf.outputs,
    fill: async (form, values, opts) => {
      const outcome = await pdf.fill(form, values, opts);
      if (outcome.kind === 'filled') {
        kept.set(outcome.document.id, {
          document: outcome.document,
          title: form.title,
          copies: opts.copies,
        });
      }
      return outcome;
    },
    output: (document, action) => pdf.output(document, action),
    discard: (document) => {
      kept.delete(document.id);
      pdf.discard(document);
    },
    remember: (values) => pdf.remember(values),
    loadRemembered: () => pdf.loadRemembered(),
    forgetRemembered: () => pdf.forgetRemembered(),
  };
}

function summaryLine(summary: PdfSpikeSummary): string {
  const warm = summary.warmMedianMs === null ? 'none' : `${String(summary.warmMedianMs)} ms`;
  return `${summary.label}, copies ${String(summary.copies)}, ${summary.values}: cold ${String(summary.coldMs)} ms, warm median ${warm}, outcomes ${summary.outcomes.join(' ')}`;
}

function verdictLine(summaries: readonly PdfSpikeSummary[]): string {
  const verdict = typicalVerdict(summaries);
  if (verdict.warmMedianMs === null) {
    return 'Typical form: not measured (no plain AcroForm in the manifest)';
  }
  return verdict.underTwoSeconds === true
    ? `Typical form: ${String(verdict.warmMedianMs)} ms, under two seconds`
    : `Typical form: ${String(verdict.warmMedianMs)} ms, two seconds or more`;
}

function Results({
  runs,
  kept,
  onDiscardAll,
}: {
  runs: PdfSpikeRun[];
  kept: KeptDocument[];
  onDiscardAll: () => void;
}): JSX.Element {
  const summaries = summarise(runs);
  return (
    <View style={BODY}>
      <View style={GROUP}>
        {summaries.map((summary) => (
          <Text key={`${summary.label}-${String(summary.copies)}-${summary.values}`} role="body">
            {summaryLine(summary)}
          </Text>
        ))}
      </View>
      <Text role="label">{verdictLine(summaries)}</Text>
      <Rule variant="soft" />
      {kept.map(({ document, title, copies }, index) => {
        const suffix = index === 0 ? '' : `-${String(index + 1)}`;
        return (
          <View key={document.id} style={GROUP}>
            <Text role="body">{`${title}, copies ${String(copies)}`}</Text>
            <View style={ACTIONS}>
              <Button
                variant="secondary"
                label="Open"
                testID={`dev.pdf-spike-open${suffix}`}
                onPress={() => {
                  void pdf.output(document, 'preview');
                }}
              />
              {pdf.outputs.download ? (
                <Button
                  variant="secondary"
                  label="Download"
                  testID={`dev.pdf-spike-download${suffix}`}
                  onPress={() => {
                    void pdf.output(document, 'download');
                  }}
                />
              ) : null}
            </View>
          </View>
        );
      })}
      {kept.length > 0 ? (
        <Button
          variant="secondary"
          label="Discard all"
          testID="dev.pdf-spike-discard"
          onPress={onDiscardAll}
        />
      ) : null}
      <Text role="caption" selectable testID="dev.pdf-spike-results">
        {JSON.stringify(runs)}
      </Text>
    </View>
  );
}

/** SCR-dev-spikes: the PDF filling spike (D-100 row 18, D-657), PM-pdf's fill timed on the forms of a local manifest. */
export function PdfSpikeScreen({ manifestUrl }: { manifestUrl: string | null }): JSX.Element {
  const allowed = manifestUrl !== null && spikeUrlAllowed(manifestUrl);
  const [state, setState] = useState<SpikeState>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const keptRef = useRef<KeptDocument[]>([]);

  useEffect(() => {
    if (manifestUrl === null || !allowed) {
      return;
    }
    let live = true;
    void loadSpikeManifest(manifestUrl).then((answer) => {
      if (live) {
        setState(answer.kind === 'loaded' ? answer : { kind: 'failed' });
      }
    });
    return () => {
      live = false;
    };
  }, [manifestUrl, allowed, attempt]);

  const discardAll = useCallback(() => {
    for (const { document } of keptRef.current) {
      pdf.discard(document);
    }
    keptRef.current = [];
    setState((current) => (current.kind === 'done' ? { ...current, kept: [] } : current));
  }, []);

  // the filled documents hold invented values only, but nothing is left in the cache
  useEffect(() => discardAll, [discardAll]);

  const run = useCallback((manifest: PdfSpikeManifest) => {
    const kept = new Map<string, KeptDocument>();
    const series =
      manifest.forms.reduce((count, entry) => count + entry.copies.length, 0) +
      (manifest.forms.some((entry) => entry.label === 'acroform') ? 1 : 0);
    setState({ kind: 'running', manifest, done: 0, total: series * SPIKE_RUNS });
    void runPdfSpike(manifest, {
      pdf: tracking(kept),
      now: () => performance.now(),
      onProgress: (done, total) => {
        setState({ kind: 'running', manifest, done, total });
      },
    }).then((runs) => {
      keptRef.current = [...kept.values()];
      setState({ kind: 'done', runs, kept: keptRef.current });
    });
  }, []);

  let body: JSX.Element;
  if (manifestUrl === null) {
    body = <Notice kind="info" text="Open this page with ?manifest=<url of the spike manifest>." />;
  } else if (!allowed) {
    body = (
      <Notice kind="error" text="Only a manifest on localhost, 127.0.0.1 or 10.0.2.2 is read." />
    );
  } else {
    switch (state.kind) {
      case 'loading':
        body = <Text role="body">Loading the manifest</Text>;
        break;
      case 'failed':
        body = (
          <Notice
            kind="error"
            text="The manifest could not be read."
            action={{
              label: 'Try again',
              testID: 'dev.pdf-spike-retry',
              onPress: () => {
                setState({ kind: 'loading' });
                setAttempt((value) => value + 1);
              },
            }}
          />
        );
        break;
      case 'loaded': {
        const { manifest } = state;
        body = (
          <View style={BODY}>
            <View style={GROUP}>
              {manifest.forms.map((entry) => (
                <Text key={entry.label} role="body">
                  {`${entry.label}: ${entry.form.title} (${entry.state})`}
                </Text>
              ))}
            </View>
            <Button
              variant="primary"
              label="Run"
              testID="dev.pdf-spike-run"
              onPress={() => {
                run(manifest);
              }}
            />
          </View>
        );
        break;
      }
      case 'running':
        body = <Text role="label">{`Run ${String(state.done)} of ${String(state.total)}`}</Text>;
        break;
      case 'done':
        body = <Results runs={state.runs} kept={state.kept} onDiscardAll={discardAll} />;
        break;
    }
  }

  return (
    <Screen
      appBar={{ variant: 'screen', title: 'PDF spike', onBack: null }}
      width="column"
      testID="dev.pdf-spike"
    >
      {body}
    </Screen>
  );
}
