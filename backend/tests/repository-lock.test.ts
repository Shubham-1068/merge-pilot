import { describe, expect, it, vi } from 'vitest';
import { withAdvisoryLock, type AdvisoryLockConnection } from '../src/adapters/persistence/repository-lock.js';

function createConnection(): AdvisoryLockConnection & { lock: ReturnType<typeof vi.fn>; unlock: ReturnType<typeof vi.fn>; release: ReturnType<typeof vi.fn> } {
  return {
    lock: vi.fn().mockResolvedValue(undefined),
    unlock: vi.fn().mockResolvedValue(undefined),
    release: vi.fn(),
  };
}

describe('repository advisory lock', () => {
  it('holds the lock around work and always unlocks and releases', async () => {
    const connection = createConnection();
    const operation = vi.fn().mockResolvedValue('done');

    await expect(withAdvisoryLock(connection, 'repo:1', operation)).resolves.toBe('done');
    expect(connection.lock).toHaveBeenCalledWith('repo:1');
    expect(connection.unlock).toHaveBeenCalledWith('repo:1');
    expect(connection.release).toHaveBeenCalledOnce();
  });

  it('releases the connection if locking or work fails', async () => {
    const connection = createConnection();
    connection.lock.mockRejectedValueOnce(new Error('database unavailable'));
    await expect(withAdvisoryLock(connection, 'repo:1', async () => 'unused')).rejects.toThrow(
      'database unavailable',
    );
    expect(connection.unlock).not.toHaveBeenCalled();
    expect(connection.release).toHaveBeenCalledOnce();

    connection.lock.mockResolvedValue(undefined);
    await expect(
      withAdvisoryLock(connection, 'repo:1', async () => {
        throw new Error('work failed');
      }),
    ).rejects.toThrow('work failed');
    expect(connection.unlock).toHaveBeenCalledOnce();
    expect(connection.release).toHaveBeenCalledTimes(2);
  });
});
