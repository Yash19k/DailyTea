import { truncateChars } from '../../shared/format';
import { TITLE_MAX_CHARS } from './common';

export { num } from './common';

export function truncateTitle(title: string): string {
  return truncateChars(title.replace(/\s+/g, ' ').trim(), Math.min(160, TITLE_MAX_CHARS));
}
