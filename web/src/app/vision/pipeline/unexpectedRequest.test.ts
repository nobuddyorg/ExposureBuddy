import { describe, expect, it } from 'vitest';

import { unexpectedRequest } from './unexpectedRequest';

describe('unexpectedRequest', () => {
  it('names the handler and the type it got', () => {
    expect(unexpectedRequest('align service', { type: 'bogus' }).message).toBe(
      'The align service got a request it does not know: bogus.',
    );
  });

  it('copes with a request that is not even an object', () => {
    expect(unexpectedRequest('worker', null).message).toBe(
      'The worker got a request it does not know: undefined.',
    );
  });
});
