import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const NearIcon: IconComponent = (props) =>
  drawIcon({ d: 'M19.500 4.500 4.500 10.600l6.200 2.700 2.700 6.200z', filled: false }, props);
