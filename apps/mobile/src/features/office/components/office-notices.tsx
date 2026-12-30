import { sentOrNull } from '@citizenrun/shared';
import { presentEndedNotice, presentNotices } from '@citizenrun/shared/pages/office-top';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Link } from '@/ui/components/link';
import { Notice } from '@/ui/components/notice';
import { Text } from '@/ui/components/text';
import { size, space } from '@/ui/tokens';

import type { OfficeBlockProps } from './office-block';
import { OFFICE_TEST_IDS } from './office-test-ids';

const STACK: ViewStyle = { gap: space.x3, paddingTop: space.x4 };
const SUCCESSOR: ViewStyle = { paddingTop: space.x1 };
const SUCCESSOR_LINK: ViewStyle = {
  minHeight: size.target,
  justifyContent: 'center',
  alignItems: 'flex-start',
};

/**
 * What the notice of an ended government says under its sentence (D-1111): the government that
 * took its place, and the way to the same office there.
 */
function EndedNotice({ data, t, ctx }: OfficeBlockProps): JSX.Element | null {
  const ended = presentEndedNotice(data.office, t, ctx);
  if (ended === null) {
    return null;
  }
  const { text, successor, link } = ended;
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
        </>
      }
    />
  );
}

/** Block 2: the notices that stand under the hero. Nothing, and no room, where none holds. */
export function OfficeNotices({ data, t, ctx }: OfficeBlockProps): JSX.Element | null {
  const notices = presentNotices(data.office, t, data.depth.partySeat);
  if (sentOrNull(data.office.ended) === null && notices.length === 0) {
    return null;
  }
  return (
    <View style={STACK}>
      <EndedNotice data={data} t={t} ctx={ctx} />
      {notices.map(({ key, ...notice }) => (
        <Notice key={key} {...notice} />
      ))}
    </View>
  );
}
