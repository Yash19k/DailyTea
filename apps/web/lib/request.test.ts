import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { clientIp, readJson, requester } from './request';

const DEVICE = '3f2b8c1e-9d4a-4f6b-8a2c-1e5d7b9c0a3f';

describe('requester', () => {
  it('reads the device id and the URI-encoded nickname from headers', () => {
    const req = new Request('http://localhost/api', {
      headers: {
        'x-device-id': DEVICE,
        'x-nickname': encodeURIComponent('Riya 🚀'),
        'x-forwarded-for': '203.0.113.7, 10.0.0.1',
      },
    });
    expect(requester(req)).toEqual({ deviceId: DEVICE, nickname: 'Riya 🚀', ip: '203.0.113.7' });
  });

  it('falls back to cookies and drops malformed values', () => {
    const fromCookies = new Request('http://localhost/api', {
      headers: { cookie: `theme=dark; tp_device=${DEVICE}; tp_nick=Arjun%20K` },
    });
    expect(requester(fromCookies)).toEqual({ deviceId: DEVICE, nickname: 'Arjun K', ip: null });

    const bad = new Request('http://localhost/api', {
      headers: { 'x-device-id': 'not-a-uuid', 'x-nickname': '%E0%A4%A' },
    });
    expect(requester(bad)).toMatchObject({ deviceId: null, nickname: '%E0%A4%A' });
  });
});

describe('clientIp', () => {
  it('prefers the first X-Forwarded-For entry, then X-Real-IP', () => {
    const ip = (headers: Record<string, string>) =>
      clientIp(new Request('http://localhost/', { headers }));
    expect(ip({ 'x-forwarded-for': ' 198.51.100.4 , 10.0.0.2' })).toBe('198.51.100.4');
    expect(ip({ 'x-real-ip': '198.51.100.9' })).toBe('198.51.100.9');
    expect(ip({})).toBeNull();
  });
});

describe('readJson', () => {
  const Body = z.object({ mode: z.enum(['tldr', 'simple']) });
  const post = (body: string, type = 'application/json') =>
    new Request('http://localhost/api', {
      method: 'POST',
      headers: { 'content-type': type },
      body,
    });

  it('returns the validated body', async () => {
    await expect(readJson(post('{"mode":"tldr"}'), Body)).resolves.toEqual({ mode: 'tldr' });
  });

  it('refuses other content types, broken JSON and invalid fields', async () => {
    await expect(readJson(post('{"mode":"tldr"}', 'text/plain'), Body)).rejects.toMatchObject({
      status: 415,
    });
    await expect(readJson(post('{'), Body)).rejects.toMatchObject({ status: 400 });
    await expect(readJson(post('{"mode":"long"}'), Body)).rejects.toMatchObject({
      status: 400,
      message: expect.stringMatching(/^mode: /),
    });
  });
});
