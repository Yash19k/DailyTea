import { triggerAdminAction } from '@techpulse/core/admin';
import { getEnv } from '@techpulse/core/env';
import type { AdminAction, TriggerResult } from '@techpulse/core/shared';

/**
 * Starts an admin action: on AWS through the jobs stack's admin-run function
 * (ADMIN_RUN_FUNCTION, invoked asynchronously), locally inside this server.
 */
export async function triggerAction(action: AdminAction): Promise<TriggerResult> {
  const fn = getEnv().ADMIN_RUN_FUNCTION;
  if (fn) {
    // Loaded only here: the Lambda client is needed for this one call.
    const { invokeAsync } = await import('@techpulse/core/aws');
    return triggerAdminAction(action, { invoke: (job) => invokeAsync(fn, { job }) });
  }
  // Loaded only here: the job registry pulls in every pipeline module (jsdom included).
  return triggerAdminAction(action, {
    runLocal: async (jobs) => (await import('@techpulse/core/jobs')).runJobsInProcess(jobs),
  });
}
