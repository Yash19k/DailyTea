import { describe, expect, it } from 'vitest';
import { CATEGORIES } from '../shared/categories';
import { SOURCE_TYPES } from '../shared/domain';
import { FETCHERS } from './registry';
import { OUTLET_NAMES, seedConfigFor, SOURCES } from './sources.config';

describe('sources.config', () => {
  it('has unique slugs and valid https URLs', () => {
    const ids = SOURCES.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const s of SOURCES) {
      expect(s.id, s.id).toMatch(/^[a-z0-9-]+$/);
      expect(new URL(s.url).protocol, s.id).toBe('https:');
      if (s.homepage) expect(new URL(s.homepage).protocol, s.id).toBe('https:');
    }
  });

  it('uses known types, categories and sane weights/caps', () => {
    for (const s of SOURCES) {
      expect(SOURCE_TYPES, s.id).toContain(s.type);
      expect(FETCHERS[s.type], s.id).toBeTypeOf('function');
      expect(CATEGORIES, s.id).toContain(s.defaultCategory);
      expect(s.weight, s.id).toBeGreaterThanOrEqual(0.5);
      expect(s.weight, s.id).toBeLessThanOrEqual(1.5);
      expect(s.fetchEveryMinutes, s.id).toBeGreaterThanOrEqual(15);
      expect(s.maxItemsPerRun, s.id).toBeGreaterThan(0);
    }
  });

  it('gives scrape_list sources a compilable link pattern', () => {
    for (const s of SOURCES.filter((x) => x.type === 'scrape_list')) {
      expect(typeof s.config?.linkPattern, s.id).toBe('string');
      expect(() => new RegExp(String(s.config?.linkPattern)), s.id).not.toThrow();
    }
  });

  it('compiles every skipTitlePattern', () => {
    for (const s of SOURCES) {
      const patterns = s.config?.skipTitlePatterns;
      if (!Array.isArray(patterns)) continue;
      for (const p of patterns)
        expect(() => new RegExp(String(p), 'i'), `${s.id}: ${p}`).not.toThrow();
    }
  });

  it('names the organization behind every official source (why-hot chip)', () => {
    const official = SOURCES.filter((s) => s.config?.official === true);
    expect(official.length).toBeGreaterThanOrEqual(8);
    for (const s of official) {
      expect(typeof s.config?.org, s.id).toBe('string');
      expect(String(s.config?.org).length, s.id).toBeGreaterThan(1);
    }
  });

  it('never crawls URLs GitHub robots.txt disallows (/*?since=*)', () => {
    const gh = SOURCES.find((s) => s.type === 'github_trending')!;
    const pages = [gh.url, ...((gh.config?.pages as string[] | undefined) ?? [])];
    for (const p of pages) expect(p).not.toContain('since=');
  });

  it('labels every seeded source with an outlet name', () => {
    for (const s of SOURCES) {
      const cfg = seedConfigFor(s);
      expect(typeof cfg.outlet, s.id).toBe('string');
      expect((cfg.outlet as string).length, s.id).toBeGreaterThan(1);
    }
    for (const slug of Object.keys(OUTLET_NAMES)) {
      expect(
        SOURCES.some((s) => s.id === slug),
        `OUTLET_NAMES has unknown slug ${slug}`,
      ).toBe(true);
    }
  });
});
