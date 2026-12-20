import { z } from 'zod';

const repositorySummarySchema = z.object({
  id: z.number().int().positive(),
  name: z.string().min(1).optional(),
  full_name: z.string().min(1).optional(),
  owner: z.object({ login: z.string().min(1) }).passthrough().optional(),
  default_branch: z.string().min(1).optional(),
}).passthrough();

const installationPayloadSchema = z.object({
  action: z.string(),
  installation: z.object({
    id: z.number().int().positive(),
    account: z.object({ login: z.string().min(1) }).passthrough().optional(),
  }).passthrough(),
  repositories: z.array(repositorySummarySchema).optional(),
  repositories_added: z.array(repositorySummarySchema).optional(),
}).passthrough();

export interface InstalledRepository {
  id: number;
  owner: string;
  name: string;
  defaultBranch: string;
}

export interface InstallationRepositoryChange {
  installationId: number;
  repositories: InstalledRepository[];
}

export function repositoriesFromInstallationEvent(
  event: string,
  payload: unknown,
): InstallationRepositoryChange | undefined {
  if (event !== 'installation' && event !== 'installation_repositories') return undefined;

  const parsed = installationPayloadSchema.parse(payload);
  const isCreatedInstallation = event === 'installation' && parsed.action === 'created';
  const isAddedRepositories = event === 'installation_repositories' && parsed.action === 'added';
  if (!isCreatedInstallation && !isAddedRepositories) return undefined;

  const repositories = isCreatedInstallation
    ? parsed.repositories ?? []
    : parsed.repositories_added ?? [];

  return {
    installationId: parsed.installation.id,
    repositories: repositories.map(repository => {
      const fullNameParts = repository.full_name?.split('/');
      const fullNameOwner = fullNameParts?.length === 2 ? fullNameParts[0] : undefined;
      const fullNameRepository = fullNameParts?.length === 2 ? fullNameParts[1] : undefined;
      const owner = repository.owner?.login ?? fullNameOwner ?? parsed.installation.account?.login;
      const name = repository.name ?? fullNameRepository;

      if (!owner || !name) {
        throw new Error(`GitHub ${event} payload has no owner/name for repository ${repository.id}.`);
      }

      return {
        id: repository.id,
        owner,
        name,
        defaultBranch: repository.default_branch ?? 'main',
      };
    }),
  };
}
