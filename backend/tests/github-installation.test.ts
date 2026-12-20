import { describe, expect, it } from 'vitest';
import { repositoriesFromInstallationEvent } from '../src/api/github-installation.js';

describe('GitHub installation repository payloads', () => {
  it('uses full_name when installation repository summaries omit owner', () => {
    const change = repositoriesFromInstallationEvent('installation', {
      action: 'created',
      installation: { id: 42, account: { login: 'test-owner' } },
      repositories: [{ id: 10, name: 'sample', full_name: 'test-owner/sample', private: false }],
    });

    expect(change).toEqual({
      installationId: 42,
      repositories: [{
        id: 10,
        owner: 'test-owner',
        name: 'sample',
        defaultBranch: 'main',
      }],
    });
  });

  it('registers repositories added to an existing installation', () => {
    const change = repositoriesFromInstallationEvent('installation_repositories', {
      action: 'added',
      installation: { id: 42, account: { login: 'test-owner' } },
      repositories_added: [{ id: 11, name: 'second-repo', full_name: 'test-owner/second-repo' }],
      repositories_removed: [],
    });

    expect(change?.repositories).toEqual([{
      id: 11,
      owner: 'test-owner',
      name: 'second-repo',
      defaultBranch: 'main',
    }]);
  });

  it('ignores unrelated installation actions and events', () => {
    expect(repositoriesFromInstallationEvent('installation', {
      action: 'deleted',
      installation: { id: 42 },
    })).toBeUndefined();
    expect(repositoriesFromInstallationEvent('ping', {})).toBeUndefined();
  });
});
