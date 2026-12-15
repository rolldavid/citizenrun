import { describe, expectTypeOf, it } from 'vitest';

import type {
  BasisSheetProps,
  CommitteeFactsProps,
  CommitteeHeaderProps,
  CommitteeTotalsProps,
  CompositionLineProps,
  FamilyLinesProps,
  FundingFooterProps,
  FundingPeriodProps,
  FundingPointerProps,
  FundingSectionProps,
  LabelChangeRowProps,
  LargerBillsProps,
  MethodSectionProps,
  MethodTableProps,
  MoneyGroupHeadingProps,
  MoneyRowDetailProps,
  MoneyRowProps,
  OwnWordsProps,
  PartyTalliesProps,
  ReceiptLinksProps,
  RecordCoverageProps,
  RecordFootersProps,
  RecordPointerProps,
  RecordReportSheetProps,
  RecordSectionProps,
  RecordSummaryProps,
  RecordTopicProps,
  ReplyBlockProps,
  ReplyEditorProps,
  TopicMoneyLineProps,
  UnderReviewProps,
  VoteRowDetailProps,
  VoteRowProps,
} from '@/ui';

// Money rows and vote rows stay in their own families, the type half: no props type of the
// records and funding components takes both a key only a money row has and a key only a vote row
// has. The file is checked by the typecheck; its one runtime case makes the suite run it.

type MoneyOnly = Exclude<keyof MoneyRowProps, keyof VoteRowProps>;
type VoteOnly = Exclude<keyof VoteRowProps, keyof MoneyRowProps>;
type Mixed<P> = [Extract<keyof P, MoneyOnly>] extends [never]
  ? false
  : [Extract<keyof P, VoteOnly>] extends [never]
    ? false
    : true;

describe('money rows and vote rows stay in their own families', () => {
  it('no props type of the 33 components mixes a money row key with a vote row key', () => {
    // The test can see a mix: each family has keys of its own, and a type with both is mixed.
    expectTypeOf<MoneyOnly>().not.toBeNever();
    expectTypeOf<VoteOnly>().not.toBeNever();
    expectTypeOf<Mixed<Record<MoneyOnly | VoteOnly, unknown>>>().toEqualTypeOf<true>();
    expectTypeOf<Mixed<Record<MoneyOnly, unknown>>>().toEqualTypeOf<false>();

    // Funding.
    expectTypeOf<Mixed<FundingSectionProps>>().toEqualTypeOf<false>();
    expectTypeOf<Mixed<FundingPeriodProps>>().toEqualTypeOf<false>();
    expectTypeOf<Mixed<MoneyGroupHeadingProps>>().toEqualTypeOf<false>();
    expectTypeOf<Mixed<MoneyRowProps>>().toEqualTypeOf<false>();
    expectTypeOf<Mixed<MoneyRowDetailProps>>().toEqualTypeOf<false>();
    expectTypeOf<Mixed<ReceiptLinksProps>>().toEqualTypeOf<false>();
    expectTypeOf<Mixed<FundingFooterProps>>().toEqualTypeOf<false>();
    expectTypeOf<Mixed<FundingPointerProps>>().toEqualTypeOf<false>();
    // Committee.
    expectTypeOf<Mixed<CommitteeHeaderProps>>().toEqualTypeOf<false>();
    expectTypeOf<Mixed<CommitteeFactsProps>>().toEqualTypeOf<false>();
    expectTypeOf<Mixed<CommitteeTotalsProps>>().toEqualTypeOf<false>();
    expectTypeOf<Mixed<BasisSheetProps>>().toEqualTypeOf<false>();
    // Disputes and method.
    expectTypeOf<Mixed<RecordReportSheetProps>>().toEqualTypeOf<false>();
    expectTypeOf<Mixed<UnderReviewProps>>().toEqualTypeOf<false>();
    expectTypeOf<Mixed<LabelChangeRowProps>>().toEqualTypeOf<false>();
    expectTypeOf<Mixed<MethodSectionProps>>().toEqualTypeOf<false>();
    expectTypeOf<Mixed<MethodTableProps>>().toEqualTypeOf<false>();
    // Record.
    expectTypeOf<Mixed<RecordSectionProps>>().toEqualTypeOf<false>();
    expectTypeOf<Mixed<RecordSummaryProps>>().toEqualTypeOf<false>();
    expectTypeOf<Mixed<RecordTopicProps>>().toEqualTypeOf<false>();
    expectTypeOf<Mixed<FamilyLinesProps>>().toEqualTypeOf<false>();
    expectTypeOf<Mixed<VoteRowProps>>().toEqualTypeOf<false>();
    expectTypeOf<Mixed<VoteRowDetailProps>>().toEqualTypeOf<false>();
    expectTypeOf<Mixed<PartyTalliesProps>>().toEqualTypeOf<false>();
    expectTypeOf<Mixed<LargerBillsProps>>().toEqualTypeOf<false>();
    expectTypeOf<Mixed<CompositionLineProps>>().toEqualTypeOf<false>();
    expectTypeOf<Mixed<RecordFootersProps>>().toEqualTypeOf<false>();
    expectTypeOf<Mixed<RecordCoverageProps>>().toEqualTypeOf<false>();
    expectTypeOf<Mixed<RecordPointerProps>>().toEqualTypeOf<false>();
    expectTypeOf<Mixed<TopicMoneyLineProps>>().toEqualTypeOf<false>();
    expectTypeOf<Mixed<OwnWordsProps>>().toEqualTypeOf<false>();
    expectTypeOf<Mixed<ReplyBlockProps>>().toEqualTypeOf<false>();
    expectTypeOf<Mixed<ReplyEditorProps>>().toEqualTypeOf<false>();
  });
});
