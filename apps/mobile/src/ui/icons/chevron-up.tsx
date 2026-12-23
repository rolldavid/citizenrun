import { drawIcon } from './draw';
import type { IconComponent } from './draw';

export const ChevronUpIcon: IconComponent = (props) =>
  drawIcon({ d: 'M6 14.5l6-6 6 6', filled: false }, props);
