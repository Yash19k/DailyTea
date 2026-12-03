import { describe, expect, it } from 'vitest';
import { applyParameters } from './ssm-env';

describe('applyParameters', () => {
  it('maps the last path segment to a variable and keeps values that are already set', () => {
    const env: NodeJS.ProcessEnv = { SITE_URL: 'https://already.example', EMPTY: '' };
    const names = applyParameters(
      [
        { Name: '/dailytea/prod/GEMINI_API_KEY', Value: 'k' },
        { Name: '/dailytea/prod/SITE_URL', Value: 'https://ssm.example' },
        { Name: '/dailytea/prod/EMPTY', Value: 'filled' },
        { Name: '/dailytea/prod/lower-case', Value: 'ignored' },
        { Name: '/dailytea/prod/NO_VALUE' },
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
