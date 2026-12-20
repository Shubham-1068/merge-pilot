import { describe, expect, it } from 'vitest';
import { evaluateRules, builtInConfig, configSchema } from '../src/domain/rules.js';
import type { PullRequest } from '../src/domain/model.js';

function pullRequest(
  changes: Array<{ path: string; additions?: number; deletions?: number }> = [
    { path: 'README.md', additions: 2 },
  ],
  overrides: Partial<PullRequest> = {},
): PullRequest {
  const changedFiles = changes.map(file => ({
    path: file.path,
    status: 'modified',
    additions: file.additions ?? 0,
    deletions: file.deletions ?? 0,
  }));
  return {
    id: 'pr-1',
    repoId: 'repo-1',
    number: 1,
    headSha: 'head',
    baseSha: 'base',
    author: 'maintainer',
    title: 'Docs',
    state: 'open',
    draft: false,
    labels: [],
    changedFiles,
    additions: changedFiles.reduce((sum, file) => sum + file.additions, 0),
    deletions: changedFiles.reduce((sum, file) => sum + file.deletions, 0),
    ciStatus: 'green',
    mergeableState: 'clean',
    status: 'ANALYZING',
    ...overrides,
  };
}

describe('auto-merge rules', () => {
  it('applies protected paths before allow rules and explicit deny before allow', () => {
    const config = configSchema.parse({
      ...builtInConfig,
      protected: { paths: ['src/auth/**'] },
      autoMerge: {
        rules: [
          { id: 'docs', action: 'ALLOW', match: { paths: ['**/*'] } },
          { id: 'large', action: 'DENY', match: { minLinesChanged: 10 } },
        ],
      },
    });

    expect(
      evaluateRules(pullRequest([{ path: 'src/auth/session.ts', additions: 1 }]), config).reasons,
    ).toContain('Protected path changed.');
    expect(
      evaluateRules(pullRequest([{ path: 'README.md', additions: 10 }]), config).reasons,
    ).toContain('Denied by rule large.');
  });

  it('defaults to deny and enforces file, line, author, label, and CI constraints', () => {
    const config = configSchema.parse({
      ...builtInConfig,
      autoMerge: {
        rules: [{
          id: 'small-docs',
          action: 'ALLOW',
          match: {
            paths: ['**/*.md'],
            maxFiles: 1,
            maxLinesChanged: 10,
            authors: ['maintainer'],
            labels: ['safe'],
            requireCiGreen: true,
          },
        }],
      },
    });

    expect(evaluateRules(pullRequest([{ path: 'src/app.ts', additions: 1 }]), config).verdict)
      .toBe('REJECT');
    expect(evaluateRules(pullRequest([{ path: 'README.md', additions: 11 }]), config).verdict)
      .toBe('REJECT');
    expect(evaluateRules(pullRequest([
      { path: 'README.md', additions: 1 },
      { path: 'guide.md', additions: 1 },
    ], { labels: ['safe'] }), config).verdict).toBe('REJECT');
    expect(evaluateRules(pullRequest([{ path: 'README.md', additions: 1 }], {
      labels: ['safe'],
      author: 'other',
    }), config).verdict).toBe('REJECT');
    expect(evaluateRules(pullRequest([{ path: 'README.md', additions: 1 }], {
      labels: ['safe'],
      ciStatus: 'failing',
    }), config).verdict).toBe('REJECT');
    expect(evaluateRules(pullRequest([{ path: 'README.md', additions: 1 }], {
      labels: ['safe'],
    }), config).verdict).toBe('APPROVE');
  });

  it('allows unknown checks only for the built-in docs rule and still rejects pending or failing checks', () => {
    expect(evaluateRules(pullRequest([{ path: 'README.md', additions: 2 }], {
    ciStatus: 'unknown',
    }), builtInConfig).verdict).toBe('APPROVE');

    expect(evaluateRules(pullRequest([{ path: 'README.md', additions: 2 }], {
    ciStatus: 'pending',
    }), builtInConfig).verdict).toBe('REJECT');
    expect(evaluateRules(pullRequest([{ path: 'README.md', additions: 2 }], {
    ciStatus: 'failing',
    }), builtInConfig).verdict).toBe('REJECT');
    expect(evaluateRules(pullRequest([{ path: 'src/app.ts', additions: 2 }], {
    ciStatus: 'unknown',
    }), builtInConfig).verdict).toBe('REJECT');
  });

  it('rejects dirty state but allows a matching docs rule for every other merge state', () => {
    const conflict = evaluateRules(pullRequest([{ path: 'README.md', additions: 1 }], {
      mergeableState: 'dirty',
    }), builtInConfig);
    expect(conflict).toMatchObject({
      verdict: 'REJECT',
      reasons: ['PR has merge conflicts.'],
    });

    for (const mergeableState of ['clean', 'blocked', 'behind', 'unknown', 'unstable', 'has_hooks']) {
      expect(evaluateRules(pullRequest([{ path: 'README.md', additions: 1 }], {
        mergeableState,
      }), builtInConfig).verdict).toBe('APPROVE');
    }

    expect(evaluateRules(pullRequest([{ path: 'src/app.ts', additions: 1 }], {
      mergeableState: 'unknown',
    }), builtInConfig)).toMatchObject({
      verdict: 'REJECT',
      reasons: ['No allow rule matched (default deny).'],
    });
  });

  it('never allows an actual dirty conflict, even with a legacy allowConflicts rule', () => {
    const config = configSchema.parse({
      ...builtInConfig,
      autoMerge: {
        rules: [{
          id: 'reviewed-docs',
          action: 'ALLOW',
          match: { paths: ['**/*.md'], allowConflicts: true },
        }],
      },
    });

    expect(evaluateRules(pullRequest([{ path: 'README.md', additions: 1 }], {
      mergeableState: 'dirty',
    }), config)).toMatchObject({
      verdict: 'REJECT',
      reasons: ['PR has merge conflicts.'],
    });
    expect(evaluateRules(pullRequest([{ path: 'src/app.ts', additions: 1 }], {
      mergeableState: 'dirty',
    }), config).verdict).toBe('REJECT');
  });
});
