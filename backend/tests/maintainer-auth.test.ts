import { describe, expect, it, vi } from 'vitest';
import { verifyMaintainer } from '../src/api/maintainer-auth.js';

describe('maintainer authentication', () => {
  it('accepts a GitHub access token only for an allowlisted maintainer', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ login: 'MaintainerOne' }), { status: 200 }),
    );

    await expect(
      verifyMaintainer('Bearer github-token', ['maintainerone'], fetcher),
    ).resolves.toEqual({ ok: true, login: 'MaintainerOne' });
    expect(fetcher).toHaveBeenCalledWith(
      'https://api.github.com/user',
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer github-token' }),
      }),
    );
  });

  it('rejects missing credentials, unlisted users, and invalid GitHub tokens', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ login: 'someone-else' }), { status: 200 }),
    );

    await expect(verifyMaintainer(undefined, ['maintainerone'], fetcher)).resolves.toEqual({
      ok: false,
      status: 401,
      error: 'Maintainer authorization required.',
    });
    await expect(
      verifyMaintainer('Bearer github-token', ['maintainerone'], fetcher),
    ).resolves.toEqual({
      ok: false,
      status: 403,
      error: 'GitHub user is not an allowed maintainer.',
    });
    fetcher.mockResolvedValue(new Response(null, { status: 401 }));
    await expect(
      verifyMaintainer('Bearer revoked-token', ['maintainerone'], fetcher),
    ).resolves.toEqual({
      ok: false,
      status: 401,
      error: 'GitHub access token is invalid.',
    });
  });

  it('fails closed when the allowlist is empty or GitHub is unavailable', async () => {
    const fetcher = vi.fn<typeof fetch>().mockRejectedValue(new Error('network error'));

    await expect(verifyMaintainer('Bearer token', [], fetcher)).resolves.toEqual({
      ok: false,
      status: 503,
      error: 'Maintainer allowlist is not configured.',
    });
    await expect(
      verifyMaintainer('Bearer token', ['maintainerone'], fetcher),
    ).resolves.toEqual({
      ok: false,
      status: 503,
      error: 'Unable to verify GitHub maintainer identity.',
    });
  });
});
