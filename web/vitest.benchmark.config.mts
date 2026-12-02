import { defineConfig } from 'vitest/config';

// The benchmarks on real photos only, minutes each, never part of `npm test`; each `npm run benchmark:*` script names its own file.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.benchmark.test.ts'],
    testTimeout: 60 * 60 * 1000,
    // The tables go straight to the terminal, without Vitest's per-line prefix, so they paste into design-decisions.md as printed.
    disableConsoleIntercept: true,
  },
});
