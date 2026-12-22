import { defineConfig } from 'vitest/config';

// Roomy limits: many tests load whole dictionaries or decode pictures, and on a busy machine the usual
// 5 s failed them for nothing. A test about speed measures it itself.
export default defineConfig({ test: { testTimeout: 30_000, hookTimeout: 60_000 } });
