import { sentOrNull } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Link } from '@/ui/components/link';
import { Notice } from '@/ui/components/notice';
import { SourceLink } from '@/ui/components/source-link';
import { Text } from '@/ui/components/text';
import { size, space } from '@/ui/tokens';

import { useOfficeSheets } from './office-sheets';
import type { OfficeBlockProps } from './office-sheets';
import { OFFICE_TEST_IDS } from './office-test-ids';
import {
  NO_DATE_NOTICE,
  presentEndedNotice,
  presentNoDateSource,
  presentNotices,
} from './present-office';

const STACK: ViewStyle = { gap: space.x3, paddingTop: space.x4 };
const SUCCESSOR: ViewStyle = { paddingTop: space.x1 };
const SUCCESSOR_LINK: ViewStyle = {
  minHeight: size.target,
  justifyContent: 'center',
  alignItems: 'flex-start',
};

/**
 * What the notice of an ended government says under its sentence (D-1111): the government that
 * took its place, the way to the same office there, and the source of both.
 */
function EndedNotice({ data, t, ctx }: OfficeBlockProps): JSX.Element | null {
  const page = useOfficeSheets();
  const ended = presentEndedNotice(data.office, t, ctx, page);
  if (ended === null) {
    return null;
  }
  const { text, successor, link, source } = ended;
  return (
    <Notice
      kind="warning"
      text={text}
      testID={`${OFFICE_TEST_IDS.notice}-ended`}
      below={
        <>
          {successor === null ? null : (
            <View style={SUCCESSOR}>
              <Text role="body">{successor}</Text>
            </View>
          )}
          {link === null ? null : (
            <Link href={link.href} row={SUCCESSOR_LINK} testID={OFFICE_TEST_IDS.noticeSuccessor}>
              <Text role="label">{link.label}</Text>
            </Link>
          )}
          {source === null ? null : <SourceLink {...source} />}
        </>
      }
    />
  );
}

/** Block 2: the notices that stand under the hero. Nothing, and no room, where none holds. */
export function OfficeNotices({ data, t, ctx }: OfficeBlockProps): JSX.Element | null {
  const page = useOfficeSheets();
  const notices = presentNotices(
    data.office,
    t,
    data.onOpenSource,
    data.depth.partySeat,
    ctx.locale,
  );
  if (sentOrNull(data.office.ended) === null && notices.length === 0) {
    return null;
  }
  return (
    <View style={STACK}>
      <EndedNotice data={data} t={t} ctx={ctx} />
      {notices.map(({ key, ...notice }) => {
        const source =
          key === NO_DATE_NOTICE ? presentNoDateSource(data.office, t, ctx, page) : null;
        return (
          <Notice
            key={key}
            {...notice}
            {...(source === null ? {} : { below: <SourceLink {...source} /> })}
          />
        );
      })}
    </View>
  );
}
