import { describe, expect, it } from 'vitest';
import { applyParameters } from './ssm-env';

describe('applyParameters', () => {
  it('maps the last path segment to a variable and keeps values that are already set', () => {
    const env: NodeJS.ProcessEnv = { SITE_URL: 'https://already.example', EMPTY: '' };
    const names = applyParameters(
      [
        { Name: '/techpulse/prod/GEMINI_API_KEY', Value: 'k' },
        { Name: '/techpulse/prod/SITE_URL', Value: 'https://ssm.example' },
        { Name: '/techpulse/prod/EMPTY', Value: 'filled' },
        { Name: '/techpulse/prod/lower-case', Value: 'ignored' },
        { Name: '/techpulse/prod/NO_VALUE' },
      ],
      env,
    );
    expect(names).toEqual(['GEMINI_API_KEY', 'SITE_URL', 'EMPTY']);
    expect(env).toEqual({
      GEMINI_API_KEY: 'k',
      SITE_URL: 'https://already.example',
      EMPTY: 'filled',
    });
  });
});
