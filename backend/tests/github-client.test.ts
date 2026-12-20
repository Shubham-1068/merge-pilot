import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { GitHubClient } from '../src/adapters/github/client.js';

describe('GitHub pull request controls', () => {
  it('sends the expected head SHA for GitHub branch updates', async () => {
    const { privateKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });
    const requests: Array<{ url: string; init?: RequestInit }> = [];
    const fetcher: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.endsWith('/app/installations/42/access_tokens')) {
        return new Response(JSON.stringify({
          token: 'test-installation-token',
          expires_at: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        }), { status: 201, headers: { 'Content-Type': 'application/json' } });
      }
      requests.push({ url, init });
      return new Response(JSON.stringify({ message: 'updated' }), {
        status: 202,
        headers: { 'Content-Type': 'application/json' },
      });
    };
    const client = new GitHubClient('123', privateKey, fetcher);

    await client.updateBranch({
      id: '1',
      owner: 'octocat',
      name: 'hello-world',
      installationId: 42,
      defaultBranch: 'main',
      paused: false,
    }, 17, 'a'.repeat(40));

    expect(requests).toHaveLength(1);
    expect(requests[0]?.url).toBe('https://api.github.com/repos/octocat/hello-world/pulls/17/update-branch');
    expect(requests[0]?.init?.method).toBe('PUT');
    expect(JSON.parse(String(requests[0]?.init?.body))).toEqual({ expected_head_sha: 'a'.repeat(40) });
  });
});
