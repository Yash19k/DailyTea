import { ApiError } from '@google/genai';
import { describe, expect, it } from 'vitest';
import { geminiQuotaInfo, toGeminiError } from './gemini';

/** A 429 body shaped like Gemini's (google.rpc QuotaFailure + RetryInfo details). */
const quotaBody = (quotaId: string, retryDelay = '10s') =>
  JSON.stringify({
    error: {
      code: 429,
      message: `You exceeded your current quota. Please retry in ${retryDelay.replace('s', '')}.5s.`,
      status: 'RESOURCE_EXHAUSTED',
      details: [
        { '@type': 'type.googleapis.com/google.rpc.Help', links: [] },
        {
          '@type': 'type.googleapis.com/google.rpc.QuotaFailure',
          violations: [{ quotaId, quotaValue: '100' }],
        },
        { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay },
      ],
    },
  });

describe('geminiQuotaInfo', () => {
  it('reads the quota id and the retry delay', () => {
    expect(geminiQuotaInfo(quotaBody('EmbedPerMinute-FreeTier', '9s'))).toEqual({
      quotaId: 'EmbedPerMinute-FreeTier',
      retryAfterMs: 9_000,
    });
  });

  it('falls back to the "retry in N s" hint and tolerates bodies without details', () => {
    expect(geminiQuotaInfo('Please retry in 12.2s.')).toEqual({ retryAfterMs: 12_200 });
    expect(geminiQuotaInfo('Internal error')).toEqual({});
  });
});

describe('toGeminiError', () => {
  it('treats a per-minute limit as a rate limit to wait out', () => {
    const err = toGeminiError(
      new ApiError({
        message: quotaBody('EmbedContentRequestsPerMinutePerUserPerProjectPerModel-FreeTier'),
        status: 429,
      }),
    );
    expect(err).toMatchObject({ kind: 'rate_limit', status: 429, retryAfterMs: 10_000 });
    expect(err.retryable).toBe(true);
    expect(err.message).toContain(
      '(EmbedContentRequestsPerMinutePerUserPerProjectPerModel-FreeTier)',
    );
  });

  it('treats daily exhaustion as quota (no retries today)', () => {
    const err = toGeminiError(
      new ApiError({
        message: quotaBody('GenerateRequestsPerDayPerProjectPerModel-FreeTier'),
        status: 429,
      }),
    );
    expect(err.kind).toBe('quota');
    expect(err.retryable).toBe(false);
  });

  it('maps other statuses by kind', () => {
    expect(toGeminiError(new ApiError({ message: 'overloaded', status: 503 })).kind).toBe('server');
    expect(toGeminiError(new ApiError({ message: 'bad key', status: 403 })).kind).toBe('auth');
  });
});
