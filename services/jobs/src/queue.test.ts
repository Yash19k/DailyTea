import type { SendMessageBatchCommand, SQSClient } from '@aws-sdk/client-sqs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  chunk,
  ingestMessage,
  parseMessage,
  processMessage,
  sendJson,
  setSqsClientForTesting,
} from './queue';

afterEach(() => setSqsClientForTesting(undefined));

function fakeClient(failOn?: number) {
  const calls: SendMessageBatchCommand[] = [];
  const send = vi.fn(async (cmd: SendMessageBatchCommand) => {
    calls.push(cmd);
    const entries = cmd.input.Entries ?? [];
    if (failOn !== undefined && calls.length === failOn) {
      return { Successful: [], Failed: [{ Id: 'm0', Code: 'Throttled', SenderFault: false }] };
    }
    return { Successful: entries.map((e) => ({ Id: e.Id })), Failed: [] };
  });
  setSqsClientForTesting({ send } as unknown as SQSClient);
  return calls;
}

describe('queue messages', () => {
  it('parses valid bodies and rejects bad ones', () => {
    expect(parseMessage(ingestMessage, '{"sourceId":7}')).toEqual({ sourceId: 7 });
    expect(parseMessage(processMessage, '{"articleId":42}')).toEqual({ articleId: 42 });
    expect(() => parseMessage(ingestMessage, 'not json')).toThrow(/not JSON/);
    expect(() => parseMessage(processMessage, '{"articleId":"42"}')).toThrow();
    expect(() => parseMessage(ingestMessage, '{"sourceId":0}')).toThrow();
  });

  it('chunks', () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunk([], 10)).toEqual([]);
  });
});

describe('sendJson', () => {
  it('sends batches of at most 10 JSON bodies', async () => {
    const calls = fakeClient();
    const bodies = Array.from({ length: 23 }, (_, i) => ({ articleId: i + 1 }));
    await expect(sendJson('https://sqs.example/q', bodies)).resolves.toBe(23);
    expect(calls.map((c) => c.input.Entries?.length)).toEqual([10, 10, 3]);
    expect(calls[0]?.input.QueueUrl).toBe('https://sqs.example/q');
    expect(calls[2]?.input.Entries?.[2]).toEqual({ Id: 'm2', MessageBody: '{"articleId":23}' });
  });

  it('does nothing for an empty list', async () => {
    const calls = fakeClient();
    await expect(sendJson('https://sqs.example/q', [])).resolves.toBe(0);
    expect(calls).toHaveLength(0);
  });

  it('throws when SQS rejects entries', async () => {
    fakeClient(2);
    const bodies = Array.from({ length: 15 }, (_, i) => ({ sourceId: i + 1 }));
    await expect(sendJson('https://sqs.example/q', bodies)).rejects.toThrow(
      /rejected 1 of 5.*Throttled/,
    );
  });
});
