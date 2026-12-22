import { defineConfig } from 'vitest/config';

export default defineConfig({ test: { testTimeout: 20_000, include: ['web/**/*.test.ts', 'web/**/*.test.tsx', 'scripts/**/*.test.ts'] } });
