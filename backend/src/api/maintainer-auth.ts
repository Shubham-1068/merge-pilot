export type MaintainerAuthResult =
  | { ok: true; login: string }
  | { ok: false; status: 401 | 403 | 503; error: string };

declare module 'fastify' {
  interface FastifyRequest {
    maintainerLogin?: string;
  }
}

export async function verifyMaintainer(
  authorization: string | undefined,
  allowedLogins: readonly string[],
  fetcher: typeof fetch = fetch,
): Promise<MaintainerAuthResult> {
  const allowed = new Set(allowedLogins.map(login => login.trim().toLowerCase()).filter(Boolean));
  if (allowed.size === 0) {
    return {
      ok: false,
      status: 503,
      error: 'Maintainer allowlist is not configured.',
    };
  }

  const match = authorization?.match(/^Bearer\s+([^\s,]+)$/i);
  if (!match) {
    return { ok: false, status: 401, error: 'Maintainer authorization required.' };
  }

  let response: Response;
  try {
    response = await fetcher('https://api.github.com/user', {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${match[1]}`,
        'X-GitHub-Api-Version': '2022-11-28',
      },
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    return {
      ok: false,
      status: 503,
      error: 'Unable to verify GitHub maintainer identity.',
    };
  }

  if (response.status === 401) {
    return { ok: false, status: 401, error: 'GitHub access token is invalid.' };
  }
  if (!response.ok) {
    return {
      ok: false,
      status: 503,
      error: 'Unable to verify GitHub maintainer identity.',
    };
  }

  let user: unknown;
  try {
    user = await response.json();
  } catch {
    return {
      ok: false,
      status: 503,
      error: 'GitHub returned an invalid identity response.',
    };
  }

  const login = user && typeof user === 'object' ? Reflect.get(user, 'login') : undefined;
  if (typeof login !== 'string' || login.length === 0) {
    return {
      ok: false,
      status: 503,
      error: 'GitHub returned an invalid identity response.',
    };
  }
  if (!allowed.has(login.toLowerCase())) {
    return { ok: false, status: 403, error: 'GitHub user is not an allowed maintainer.' };
  }
  return { ok: true, login };
}
