export interface AdvisoryLockConnection {
  lock(key: string): Promise<void>;
  unlock(key: string): Promise<void>;
  release(): void;
}

export async function withAdvisoryLock<T>(
  connection: AdvisoryLockConnection,
  key: string,
  operation: () => Promise<T>,
): Promise<T> {
  let acquired = false;
  try {
    await connection.lock(key);
    acquired = true;
    return await operation();
  } finally {
    try {
      if (acquired) await connection.unlock(key);
    } finally {
      connection.release();
    }
  }
}
