import { useRef, useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import type { ReportControl } from '@/ui/present/present-funding';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';
import { typography } from '@/ui/typography';

import { Button } from './button';
import { Icon } from './icon';
import { Popover } from './popover';
import { Pressable } from './pressable';
import { Sheet } from './sheet';
import { Text } from './text';
import { UnderReview } from './under-review';

export type TopicMoneyLineProps = {
  /** The one sentence under a topic that names listed committees, as it was sent. */
  line: string;
  /** The fixed sentence that says what the line does and does not show. */
  footer: string;
  /** The line's own press, where it is not a link. */
  onPress: (() => void) | null;
  /** Where the line leads: the rows it names, or the topic's list. */
  href: string | null;
  /** The topic's list of committees, under a line that names some. */
  list: { label: string; href: string } | null;
  /** The committees that could not be checked, named behind the line's press. */
  unchecked: {
    title: string;
    names: readonly string[];
    list: { label: string; href: string };
  } | null;
  /**
   * Opens the report sheet, or with `href` the correction form for a reader with no session;
   * offline it is the disabled form.
   */
  report: ReportControl;
  /** A held line: the notice with `line`, then the footer. */
  underReview: boolean;
  testID: string;
};

const UNDER: ViewStyle = { marginTop: space.x1 };
// The sentence with its mark after it; a sentence that wraps gives the mark its room.
const LINE: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x2 };
const GIVES_WAY: ViewStyle = { flexShrink: 1 };
const CONTROLS: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  gap: space.x2,
  marginTop: space.x1,
  // A quiet button's words stand on the text's edge.
  marginLeft: -space.x2,
};
const NAMES: ViewStyle = { gap: space.x1 };
const UNDER_TITLE: ViewStyle = { marginTop: space.x2 };
// The small button keeps its own width, under the names.
const DETAIL_CONTROL: ViewStyle = { marginTop: space.x3, alignItems: 'flex-start' };

/**
 * What a pressable line draws at the least: one line of caption text. Its target reaches past that,
 * above and below, up to the smallest target.
 */
const LINE_DRAWN = {
  width: size.target,
  height: typography.caption.style.lineHeight ?? size.target,
};

/** One control under the line, in each of the forms a control that writes can take. */
function Control({
  control,
  testID,
}: {
  control: ReportControl;
  testID: string;
}): JSX.Element | null {
  if (control === null) {
    return null;
  }
  if ('disabled' in control) {
    return (
      <Button variant="quiet" size="sm" label={control.label} disabled={true} testID={testID} />
    );
  }
  if ('href' in control) {
    return (
      <Button variant="quiet" size="sm" label={control.label} href={control.href} testID={testID} />
    );
  }
  return (
    <Button
      variant="quiet"
      size="sm"
      label={control.label}
      onPress={control.onPress}
      testID={testID}
    />
  );
}

/**
 * C-TopicMoneyLine: the one line under a topic that names the listed committees, and its footer,
 * in the type of the votes' own sentences: no larger and no heavier than they are.
 * The sentence as it was sent, with every name plain text inside it; where it leads somewhere the
 * whole sentence is one target. The footer always stands under the line and is read after it. A
 * line that says some committees could not be checked names them behind its press: a popover by
 * the line, and a sheet on a phone. A held line is the notice and the footer, with nothing to
 * press. Nothing here is an amount, a count, a date or a quote of its own, and no name is a link,
 * a tag or a chip.
 */
export function TopicMoneyLine({
  line,
  footer,
  onPress,
  href,
  list,
  unchecked,
  report,
  underReview,
  testID,
}: TopicMoneyLineProps): JSX.Element {
  const target = useRef<ViewInstance>(null);
  const [open, setOpen] = useState(false);
  const layout = useBreakpoint();
  const close = (): void => {
    setOpen(false);
  };

  const footerLine = (
    <View style={UNDER}>
      <Text role="caption" tone="secondary" selectable={true}>
        {footer}
      </Text>
    </View>
  );

  if (underReview) {
    return (
      <View>
        <UnderReview text={line} testID={testID} />
        {footerLine}
      </View>
    );
  }

  const sentence = (
    <View style={LINE}>
      <View style={GIVES_WAY}>
        <Text role="caption" tone="secondary">
          {line}
        </Text>
      </View>
      <Icon name="chevronRight" size="small" tone="secondary" />
    </View>
  );

  let drawn: JSX.Element;
  if (href !== null) {
    drawn = (
      <Pressable role="link" label={line} href={href} drawn={LINE_DRAWN} testID={testID}>
        {sentence}
      </Pressable>
    );
  } else if (unchecked !== null) {
    // The line opens what it names, so it says that it is closed or open.
    drawn = (
      <Pressable
        ref={target}
        role="button"
        label={line}
        state={{ expanded: open }}
        drawn={LINE_DRAWN}
        onPress={() => {
          setOpen(true);
        }}
        testID={testID}
      >
        {sentence}
      </Pressable>
    );
  } else if (onPress !== null) {
    drawn = (
      <Pressable role="link" label={line} drawn={LINE_DRAWN} onPress={onPress} testID={testID}>
        {sentence}
      </Pressable>
    );
  } else {
    drawn = (
      <Text role="caption" tone="secondary" selectable={true} testID={testID}>
        {line}
      </Text>
    );
  }

  const detail =
    unchecked === null ? null : (
      <>
        <View style={NAMES}>
          {unchecked.names.map((name, index) => (
            <Text key={index} role="body" selectable={true}>
              {name}
            </Text>
          ))}
        </View>
        <View style={DETAIL_CONTROL}>
          <Button
            variant="quiet"
            size="sm"
            label={unchecked.list.label}
            href={unchecked.list.href}
            testID={`${testID}-detail-list`}
          />
        </View>
      </>
    );

  return (
    <View>
      {drawn}
      {footerLine}
      {list === null && report === null ? null : (
        <View style={CONTROLS}>
          {list === null ? null : (
            <Button
              variant="quiet"
              size="sm"
              label={list.label}
              href={list.href}
              testID={`${testID}-list`}
            />
          )}
          <Control control={report} testID={`${testID}-report`} />
        </View>
      )}
      {unchecked === null || href !== null ? null : layout.breakpoint === 'compact' ? (
        <Sheet open={open} onClose={close} title={unchecked.title} testID={`${testID}-detail`}>
          {detail}
        </Sheet>
      ) : (
        <Popover
          open={open}
          onClose={close}
          anchor={target}
          label={unchecked.title}
          testID={`${testID}-detail`}
        >
          <Text role="label">{unchecked.title}</Text>
          <View style={UNDER_TITLE}>{detail}</View>
        </Popover>
      )}
    </View>
  );
}
