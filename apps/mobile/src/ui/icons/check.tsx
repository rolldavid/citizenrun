import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const CheckIcon: IconComponent = (props) =>
  drawIcon({ d: 'M5 12.500 9.500 17 19 7.500', filled: false }, props);
