import { expect, type Page } from '@playwright/test';

import { test as base } from './coverage';
import { createPageTree } from './pages';

interface Fixtures {
  /** A function of `page`, not a tree, so a spec with a second browser context can point it there. */
  on: typeof createPageTree;
  /** Parts of the console errors a test provokes on purpose; set it with `test.use` around that test alone, and say why. */
  expectedConsoleErrors: readonly string[];
  failOnPageProblems: void;
}

/** Fails a test on an uncaught error or an unexpected console error (a CSP violation is one) in its own `page`, not in a context it opens itself. */
async function failOnPageProblems(
  page: Page,
  expected: readonly string[],
  runTest: () => Promise<void>,
) {
  const uncaught: string[] = [];
  const logged: string[] = [];
  page.on('pageerror', (error) => uncaught.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') logged.push(message.text());
  });
  await runTest();
  expect(uncaught, 'uncaught errors').toEqual([]);
  expect(
    logged.filter((text) => !expected.some((part) => text.includes(part))),
    'console errors',
  ).toEqual([]);
}

export const test = base.extend<Fixtures>({
  // Named provide, not use: inside a property called on, `use` reads to react-hooks/rules-of-hooks as a hook.
  on: async ({}, provide) => {
    await provide((page) => createPageTree(page));
  },
  expectedConsoleErrors: [[], { option: true }],
  failOnPageProblems: [
    async ({ page, expectedConsoleErrors }, provide) =>
      failOnPageProblems(page, expectedConsoleErrors, provide),
    { auto: true },
  ],
});

export { expect } from '@playwright/test';
