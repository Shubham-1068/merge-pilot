import { describe, expect, it } from 'vitest';
import { bullMqJobId } from '../src/adapters/queue/job-id.js';

describe('BullMQ custom job IDs', () => {
  it('replaces forbidden colons in job ID components', () => {
    const id = bullMqJobId('reconcile', '123:abc', 'sha');

    expect(id).toBe('reconcile-123_abc-sha');
    expect(id).not.toContain(':');
  });
});
