import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    env: {
      NODE_ENV: 'test',
      LOG_LEVEL: 'silent',
      LLM_PROVIDER: 'mock',
      EMBEDDING_PROVIDER: 'mock',
      GEMINI_API_KEY: '',
      OPENAI_API_KEY: '',
    },
  },
});
