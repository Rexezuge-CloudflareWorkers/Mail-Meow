import { spaI18n } from '../i18n';

/**
 * The locale to format dates and numbers in: the one in effect, else the stored
 * choice, else the browser's, else English.
 */
export function resolveLocale(lng?: string | null): string {
  return lng ? spaI18n.normalize(lng) : spaI18n.detect();
}
