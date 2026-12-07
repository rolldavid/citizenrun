import { drawIcon } from './draw';
import type { IconComponent } from './draw';

/** The filled heart's outline on the 24-unit grid: the icon's, and the large heart a double tap stamps. */
export const heartFilledPath =
  'M12 20.200c-4.400-3.200-7.800-6.300-7.800-10A4.400 4.400 0 0 1 12 7.400a4.400 4.400 0 0 1 7.800 2.800c0 3.700-3.400 6.800-7.800 10z';

export const HeartFilledIcon: IconComponent = (props) =>
  drawIcon({ d: heartFilledPath, filled: true }, props);
