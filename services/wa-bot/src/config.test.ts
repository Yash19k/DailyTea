import { describe, expect, it } from 'vitest';
import { GROUP_JID, loadConfig, siteAccess } from './config.ts';

const TOKEN = 'synthetic-bot-token-0123456789abcdef0123';

describe('config', () => {
  it('is off by default, and empty values count as unset', () => {
    const c = loadConfig({ ENABLE_WA_BOT: '', SITE_URL: '', WA_GROUP_JID: '  ' });
    expect(c).toMatchObject({
      ENABLE_WA_BOT: false,
      WA_BOT_BREAKING: false,
      DIGEST_TIME: '08:30',
      TIMEZONE: 'Asia/Kolkata',
      AUTH_DIR: 'auth',
      DATA_DIR: 'data',
      HEALTH_HOST: '127.0.0.1',
      HEALTH_PORT: 8080,
    });
    expect(c.WA_GROUP_JID).toBeUndefined();
  });

  it('reads a full configuration', () => {
    const c = loadConfig({
      ENABLE_WA_BOT: 'TRUE',
      SITE_URL: 'https://techpulse.example/',
      BOT_TOKEN: TOKEN,
      WA_GROUP_JID: '120363000000000001@g.us',
      DIGEST_TIME: '07:45',
      WA_BOT_BREAKING: '1',
      HEALTH_PORT: '9090',
    });
    expect(c).toMatchObject({
      ENABLE_WA_BOT: true,
      SITE_URL: 'https://techpulse.example',
      DIGEST_TIME: '07:45',
      WA_BOT_BREAKING: true,
      HEALTH_PORT: 9090,
    });
    expect(siteAccess(c)).toEqual({ siteUrl: 'https://techpulse.example', botToken: TOKEN });
  });

  it('rejects bad values, naming the setting', () => {
    expect(() => loadConfig({ WA_GROUP_JID: '910000000000@s.whatsapp.net' })).toThrow(
      /WA_GROUP_JID/,
    );
    expect(() => loadConfig({ DIGEST_TIME: '8:30' })).toThrow(/DIGEST_TIME/);
    expect(() => loadConfig({ BOT_TOKEN: 'short' })).toThrow(/BOT_TOKEN/);
    expect(() => loadConfig({ TIMEZONE: 'Mars/Olympus_Mons' })).toThrow(/TIMEZONE/);
    expect(() => loadConfig({ ENABLE_WA_BOT: 'yes' })).toThrow(/ENABLE_WA_BOT/);
    expect(() => loadConfig({ SITE_URL: 'ftp://techpulse.example' })).toThrow(/SITE_URL/);
    expect(() => siteAccess(loadConfig({}))).toThrow('Set SITE_URL and BOT_TOKEN');
  });

  it('accepts both kinds of group id', () => {
    expect(GROUP_JID.test('120363000000000001@g.us')).toBe(true);
    expect(GROUP_JID.test('910000000000-1600000000@g.us')).toBe(true);
    expect(GROUP_JID.test('910000000000@s.whatsapp.net')).toBe(false);
  });
});
