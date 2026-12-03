import { SendMessageBatchCommand, SQSClient } from '@aws-sdk/client-sqs';
import { z } from 'zod';

/** Messages on IngestQueue (one source each) and ProcessQueue (one article each). */
export const ingestMessage = z.object({ sourceId: z.number().int().positive() });
export const processMessage = z.object({ articleId: z.number().int().positive() });

export function parseMessage<S extends z.ZodType>(schema: S, body: string): z.output<S> {
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    throw new Error(`Queue message is not JSON: ${body.slice(0, 80)}`);
  }
  return schema.parse(json);
}

export function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

let client: SQSClient | undefined;

/** For tests. */
export function setSqsClientForTesting(c: SQSClient | undefined): void {
  client = c;
}

/**
 * Sends JSON bodies in batches of 10 (the SQS maximum). Throws if SQS rejects any entry,
 * so the caller's run fails visibly instead of silently dropping work.
 */
export async function sendJson(queueUrl: string, bodies: readonly unknown[]): Promise<number> {
  if (bodies.length === 0) return 0;
  client ??= new SQSClient({});
  let sent = 0;
  for (const batch of chunk(bodies, 10)) {
    const res = await client.send(
      new SendMessageBatchCommand({
        QueueUrl: queueUrl,
        Entries: batch.map((body, i) => ({ Id: `m${i}`, MessageBody: JSON.stringify(body) })),
      }),
    );
    if (res.Failed?.length) {
      const codes = res.Failed.map((f) => f.Code ?? 'unknown').join(', ');
      throw new Error(`SQS rejected ${res.Failed.length} of ${batch.length} message(s): ${codes}`);
    }
    sent += res.Successful?.length ?? 0;
  }
  return sent;
}
