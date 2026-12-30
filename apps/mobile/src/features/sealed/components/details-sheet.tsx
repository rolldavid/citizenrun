import type { JSX } from 'react';
import { ScrollView, View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { PRIVATE_CHATS_PATH } from '@/lib/private-chats-open';
import { Button } from '@/ui/components/button';
import { Disclosure } from '@/ui/components/disclosure';
import { ListRow } from '@/ui/components/list-row';
import { Notice } from '@/ui/components/notice';
import { QR_LARGE, QrCode } from '@/ui/components/qr-code';
import { ROW_ROOM } from '@/ui/components/row-room';
import { Sheet } from '@/ui/components/sheet';
import { SheetHead } from '@/ui/components/sheet-head';
import { Skeleton } from '@/ui/components/skeleton';
import { Text } from '@/ui/components/text';
import { size, space } from '@/ui/tokens';

import type { DetailsViewModel } from '../view-models/sealed.types';

import { LockLine } from './lock-line';
import { comparedText } from './present-sealed';
import { useSealedCtx } from './use-sealed-ctx';

const SCROLLS: ViewStyle = { flexGrow: 0, flexShrink: 1, ...ROW_ROOM.area };
const PART: ViewStyle = { gap: space.x4, paddingBottom: space.x2, ...ROW_ROOM.content };
const WHO: ViewStyle = { gap: space.x2 };
const SAFETY: ViewStyle = { flexDirection: 'row', flexWrap: 'wrap', gap: space.x2 };
const HOW: ViewStyle = { gap: space.x2 };
const CODE: ViewStyle = { alignItems: 'center' };
const HALVES: ViewStyle = { flexDirection: 'row', flexWrap: 'wrap', gap: space.x4 };
// Two halves stand side by side where each has room for two groups of digits, and else one below the other.
const HALF: ViewStyle = { flexGrow: 1, flexBasis: size.target * 3, gap: space.x1 };
const GROUPS: ViewStyle = { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.x3 };
const ANSWERS: ViewStyle = { gap: space.x2 };

function Details({ vm }: { vm: DetailsViewModel }): JSX.Element {
  const ctx = useSealedCtx();
  const { t } = ctx;
  const { isGroup, other, compared } = vm;
  return (
    <View style={PART}>
      <View style={WHO}>
        <LockLine />
        <Text role="body">{t('sealed:details.who')}</Text>
      </View>
      <View>
        {isGroup || other === null || compared === null ? null : (
          <ListRow
            title={t('sealed:details.compare', { name: other.name })}
            subtitle={comparedText(compared, ctx)}
            onPress={vm.onCompare}
            trailing={{ kind: 'chevron' }}
            testID="sealed.compare"
          />
        )}
        <ListRow
          title={t('sealed:details.devices')}
          href={PRIVATE_CHATS_PATH}
          trailing={{ kind: 'chevron' }}
          testID="sealed.your-devices"
        />
      </View>
      <View style={SAFETY}>
        {vm.onBlock === null ? null : (
          <Button
            variant="secondary"
            label={t('sealed:report.block')}
            onPress={vm.onBlock}
            testID="sealed.block"
          />
        )}
        <Button
          variant="secondary"
          label={t('sealed:report.report')}
          onPress={vm.onReport}
          testID="sealed.report"
        />
      </View>
      <Disclosure
        labels={{ open: t('sealed:details.how'), close: t('sealed:details.howClose') }}
        icon="info"
        quiet={true}
        testID="sealed.how"
      >
        <View style={HOW}>
          <Text role="body">{t('sealed:details.seen')}</Text>
          <Text role="body">{t('sealed:details.trust')}</Text>
          <Text role="body">{t('sealed:details.shared')}</Text>
          <Text role="body">{t('sealed:details.app')}</Text>
          {vm.inBrowser ? <Text role="body">{t('sealed:details.browser')}</Text> : null}
        </View>
      </Disclosure>
    </View>
  );
}

/** One person's half of the numbers, read as one line. */
function Half({ who, groups }: { who: string; groups: readonly string[] }): JSX.Element {
  return (
    <View style={HALF} accessible={true} testID="sealed.half">
      <Text role="caption" tone="secondary">
        {who}
      </Text>
      <View style={GROUPS}>
        {groups.map((group, at) => (
          <Text key={at} role="bodyStrong" tabular={true}>
            {group}
          </Text>
        ))}
      </View>
    </View>
  );
}

function Compare({ vm, name }: { vm: DetailsViewModel; name: string }): JSX.Element {
  const { t } = useSealedCtx();
  const { numbers } = vm;
  return (
    <View style={PART}>
      {vm.differs ? (
        <Notice
          kind="warning"
          text={t('sealed:compare.warning', { name })}
          testID="sealed.differs"
        />
      ) : (
        <>
          {vm.hasNewNumbers ? (
            <Notice
              kind="warning"
              text={t('sealed:compare.again', { name })}
              testID="sealed.new-numbers"
            />
          ) : null}
          <Text role="body">{t('sealed:compare.body', { name })}</Text>
        </>
      )}
      <View style={CODE}>
        {numbers === null ? (
          <Skeleton shape="block" width={QR_LARGE} height={QR_LARGE} />
        ) : numbers.code === null ? null : (
          <QrCode matrix={numbers.code} label={t('sealed:compare.code', { name })} large={true} />
        )}
      </View>
      {numbers === null ? null : (
        <View style={HALVES}>
          <Half who={t('sealed:compare.you')} groups={numbers.you} />
          <Half who={name} groups={numbers.other} />
        </View>
      )}
    </View>
  );
}

/**
 * The details of a private chat: the lock, who can read it, and what else there is to know, each a
 * press away. Comparing with the other person is its second step.
 */
export function DetailsSheet({ vm }: { vm: DetailsViewModel }): JSX.Element {
  const { t } = useSealedCtx();
  const { other } = vm;
  const comparing = vm.step === 'compare' && other !== null;
  const title = comparing
    ? t('sealed:details.compare', { name: other.name })
    : t('sealed:details.title');
  return (
    <Sheet
      open={vm.open}
      onClose={vm.onClose}
      label={title}
      footer={
        comparing && !vm.differs ? (
          <View style={ANSWERS}>
            <Button
              variant="primary"
              size="lg"
              fullWidth={true}
              label={t('sealed:compare.match')}
              disabled={vm.numbers === null}
              onPress={vm.onMatch}
              testID="sealed.match"
            />
            {vm.onScan === null ? null : (
              <Button
                variant="secondary"
                size="lg"
                fullWidth={true}
                label={t('sealed:compare.scan', { name: other.name })}
                onPress={vm.onScan}
                testID="sealed.scan"
              />
            )}
            <Button
              variant="quiet"
              size="lg"
              fullWidth={true}
              label={t('sealed:compare.noMatch')}
              disabled={vm.numbers === null}
              onPress={vm.onNoMatch}
              testID="sealed.no-match"
            />
          </View>
        ) : null
      }
      testID="sealed.details"
    >
      <SheetHead
        title={title}
        takesFocus={comparing}
        onBack={vm.onBack}
        onClose={vm.onClose}
        closeLabel={t('common:done')}
        testID="sealed.details"
      />
      <ScrollView style={SCROLLS} showsVerticalScrollIndicator={false}>
        {comparing ? <Compare vm={vm} name={other.name} /> : <Details vm={vm} />}
      </ScrollView>
    </Sheet>
  );
}
