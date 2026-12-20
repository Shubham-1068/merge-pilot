import { sql } from './postgres-repo.js';
import { withAdvisoryLock } from './repository-lock.js';

export async function withRepositoryLock<T>(
  repoId: string,
  operation: () => Promise<T>,
): Promise<T> {
  const reserved = await sql.reserve();
  return withAdvisoryLock(
    {
      lock: async key => {
        await reserved`select pg_advisory_lock(hashtext(${key}),hashtext('pr-merge-queue'))`;
      },
      unlock: async key => {
        await reserved`select pg_advisory_unlock(hashtext(${key}),hashtext('pr-merge-queue'))`;
      },
      release: () => reserved.release(),
    },
    `repo:${repoId}`,
    operation,
  );
}
