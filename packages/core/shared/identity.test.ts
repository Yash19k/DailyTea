import { describe, expect, it } from 'vitest';
import { isDeviceId, NICKNAME_MAX, normalizeNickname, uuidFromBytes } from './identity';

// Invisible characters, built from code points so the source stays readable.
const RLO = String.fromCodePoint(0x202e); // right-to-left override
const PDF = String.fromCodePoint(0x202c); // pop directional formatting
const ZWSP = String.fromCodePoint(0x200b); // zero-width space
const ACUTE = String.fromCodePoint(0x301); // combining acute accent

describe('isDeviceId', () => {
  it('accepts lowercase v4 UUIDs only', () => {
    expect(isDeviceId('3f2b8c1e-9d4a-4f6b-8a2c-1e5d7b9c0a3f')).toBe(true);
    expect(isDeviceId('3F2B8C1E-9D4A-4F6B-8A2C-1E5D7B9C0A3F')).toBe(false);
    expect(isDeviceId('3f2b8c1e-9d4a-1f6b-8a2c-1e5d7b9c0a3f')).toBe(false); // v1
    expect(isDeviceId("x' or 1=1 --")).toBe(false);
    expect(isDeviceId(42)).toBe(false);
  });
});

describe('normalizeNickname', () => {
  it('strips control and bidi characters and collapses whitespace', () => {
    expect(normalizeNickname(`  Riya ${RLO}gnp.exe${PDF}\n\t Sharma${ZWSP} `)).toBe(
      'Riya gnp.exe Sharma',
    );
  });

  it('keeps emoji and counts characters, not UTF-16 units', () => {
    expect(normalizeNickname('Arjun 🚀')).toBe('Arjun 🚀');
    expect(normalizeNickname('😀'.repeat(30))).toBe('😀'.repeat(NICKNAME_MAX));
  });

  it('composes accents (NFC)', () => {
    expect(normalizeNickname(`Jose${ACUTE}`)).toBe(`Jos${String.fromCodePoint(0xe9)}`);
  });

  it('returns null for blank or non-string input', () => {
    expect(normalizeNickname('   ')).toBeNull();
    expect(normalizeNickname(ZWSP)).toBeNull();
    expect(normalizeNickname(undefined)).toBeNull();
    expect(normalizeNickname(7)).toBeNull();
  });
});

describe('uuidFromBytes', () => {
  it('sets the version and variant bits', () => {
    expect(uuidFromBytes(new Uint8Array(16))).toBe('00000000-0000-4000-8000-000000000000');
    expect(uuidFromBytes(new Uint8Array(16).fill(255))).toBe(
      'ffffffff-ffff-4fff-bfff-ffffffffffff',
    );
    expect(isDeviceId(uuidFromBytes(crypto.getRandomValues(new Uint8Array(16))))).toBe(true);
  });
});
