import type { BreakingAlert } from '../ranking/breaking';
import { pushToSubscribers, type PushResult } from './send';

/**
 * The rank job's breaking notifier (SPEC §11.6): devices that opted into breaking news,
 * limited to their categories when they picked any. The rank job already enforced the
 * rule, the daily cap and quiet hours when it claimed the alert.
 */
export function pushBreaking(alert: BreakingAlert): Promise<PushResult> {
  return pushToSubscribers(
    (prefs) =>
      prefs.breaking &&
      (prefs.categories.length === 0 || prefs.categories.includes(alert.category)),
    {
      title: `🚨 Breaking · ${alert.sourceCount} outlets`,
      body: alert.title,
      url: `/story/${alert.clusterId}`,
      tag: `breaking-${alert.clusterId}`,
    },
  );
}
