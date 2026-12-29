import { useRef } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import { CommitteeFacts } from '@/ui/components/committee-facts';
import { CommitteeHeader } from '@/ui/components/committee-header';
import { CommitteeTotals } from '@/ui/components/committee-totals';
import { FactRow } from '@/ui/components/fact-row';
import { ReceiptLinks } from '@/ui/components/receipt-links';
import { RowsCard } from '@/ui/components/rows-card';
import { SectionHeader } from '@/ui/components/section-header';
import { Text } from '@/ui/components/text';
import { presentCommittee, presentCommitteeTopics } from '@/ui/present/present-committee';
import { space } from '@/ui/tokens';

import type { CommitteeViewModel } from '../view-models/committee.types';
import { COMMITTEE_TEST_IDS as TOPIC_TEST_IDS } from '../view-models/test-ids';

import {
  CommitteeCampaign,
  CommitteeLobbying,
  CommitteeSources,
  CommitteeTransfers,
} from './committee-money';
import { CommitteeTopics } from './committee-topics';
import { COMMITTEE_TEST_IDS, SOURCES_METHOD_HREF } from './funding-ids';
import { useFundingWords } from './funding-words';
import { LANDING, LANDING_STYLE, useLandOnce } from './land-once';
import { usePublicPageReady } from './public-page';

// What the screen draws once the committee has answered. It loads it on demand, by
// './committee-page-loader' (D-448).

type ReadyCommittee = Extract<CommitteeViewModel, { status: 'ready' }>;

const PAGE: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x12 };
const BLOCK: ViewStyle = { marginTop: space.x8 };
const NOTE: ViewStyle = { marginTop: space.x2 };

const TOTALS_TEST_IDS = {
  reported: COMMITTEE_TEST_IDS.totalsReported,
  reach: COMMITTEE_TEST_IDS.reach,
} as const;

/**
 * The page itself: what the committee registered as, the topics whose list it is on, what its own
 * filings and words say and what it reported, each as it was sent. It names no person but the one whose own campaign committee it is: every row is about
 * the committee, and the only other pages it leads to are other committees' and the official ones.
 */
export function CommitteePage({ vm }: { vm: ReadyCommittee }): JSX.Element {
  const { t, funding, ctx } = useFundingWords();
  const { committee, focus, publicPage, onOpenLink } = vm.data;
  usePublicPageReady(publicPage);
  const page = presentCommittee(committee, funding, ctx, {
    onOpenLink,
    sourcesMethodHref: SOURCES_METHOD_HREF,
  });
  const topics = presentCommitteeTopics(committee.topics, funding);

  // A link into the page lands once, on the block that holds what it names; an item the page does
  // not have lands nowhere.
  const factsFrame = useRef<ViewInstance>(null);
  const landsOnFacts =
    focus?.param === 'fact' &&
    page.facts !== null &&
    committee.facts.some((fact) => fact.reportTarget?.targetKey === focus.value);
  useLandOnce(factsFrame, landsOnFacts);
  const { dropped, sources, campaign, transfers, lobbying, registrant } = page;
  return (
    <View style={PAGE}>
      <CommitteeHeader {...page.header} testID={COMMITTEE_TEST_IDS.header} />

      {page.kind.rows.length === 0 ? null : (
        <View style={BLOCK} testID={COMMITTEE_TEST_IDS.kind}>
          <SectionHeader label={page.kind.title} />
          <RowsCard>
            {page.kind.rows.map((row) => (
              <FactRow key={row.label} label={row.label} value={row.value} />
            ))}
          </RowsCard>
        </View>
      )}

      {topics === null ? null : (
        <View style={BLOCK}>
          <CommitteeTopics
            title={topics.title}
            entries={topics.entries}
            landing={focus?.param === 'topic' ? focus.value : null}
            testID={TOPIC_TEST_IDS.topics}
          />
        </View>
      )}

      {page.facts === null ? null : (
        <View
          ref={factsFrame}
          style={landsOnFacts ? [BLOCK, LANDING_STYLE] : BLOCK}
          {...(landsOnFacts ? LANDING : {})}
        >
          <CommitteeFacts
            {...page.facts}
            itemTestID={COMMITTEE_TEST_IDS.fact}
            testID={COMMITTEE_TEST_IDS.facts}
          />
        </View>
      )}

      {sources === null ? null : (
        <View style={BLOCK}>
          <CommitteeSources sources={sources} />
        </View>
      )}

      {campaign === null ? null : (
        <View style={BLOCK}>
          <CommitteeCampaign campaign={campaign} />
        </View>
      )}

      <View style={BLOCK}>
        <CommitteeTotals
          {...page.totals}
          partTestIDs={TOTALS_TEST_IDS}
          testID={COMMITTEE_TEST_IDS.totals}
        />
      </View>

      {transfers === null ? null : (
        <View style={BLOCK}>
          <CommitteeTransfers transfers={transfers} />
        </View>
      )}

      {lobbying === null ? null : (
        <View style={BLOCK}>
          <CommitteeLobbying lobbying={lobbying} />
        </View>
      )}

      {registrant === null ? null : (
        <View style={BLOCK} testID={registrant.testID}>
          <SectionHeader label={registrant.title} />
          <RowsCard>
            {registrant.rows.map((row) => (
              <FactRow key={row.testID} {...row} />
            ))}
          </RowsCard>
        </View>
      )}

      {page.links.links.length === 0 ? null : (
        <View style={BLOCK} testID={COMMITTEE_TEST_IDS.links}>
          <RowsCard>
            <ReceiptLinks {...page.links} testID={COMMITTEE_TEST_IDS.links} />
          </RowsCard>
        </View>
      )}

      {dropped === 0 ? null : (
        <View style={NOTE}>
          <Text role="caption" tone="secondary">
            {t('funding:ui.newerLines')}
          </Text>
        </View>
      )}
    </View>
  );
}
