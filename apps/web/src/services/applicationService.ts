import { api } from '../lib/api';
import type { ApplicationApiKey, ConnectedApplication } from '../types';

type CreateApplicationPayload = Parameters<typeof api.createApplication>[0]['body'];
type UpdateApplicationPayload = Parameters<typeof api.updateApplication>[0]['body'];

export function listApplications(): Promise<{ applications: ConnectedApplication[] }> {
  return api.listApplications();
}

export function createApplication(body: CreateApplicationPayload): Promise<{ application: ConnectedApplication }> {
  return api.createApplication({ body });
}

export function updateApplication(body: UpdateApplicationPayload): Promise<{ application: ConnectedApplication }> {
  return api.updateApplication({ body });
}

export function deleteApplication(applicationId: string): Promise<{ success: boolean }> {
  return api.deleteApplication({ body: { applicationId } });
}

export function createOAuth2Authorization(applicationId: string): Promise<{ authorizationUrl: string }> {
  return api.createOAuth2Authorization({ body: { applicationId } });
}

export function listApiKeys(applicationId: string): Promise<{ apiKeys: ApplicationApiKey[] }> {
  return api.listApiKeys({ query: { applicationId } });
}

export function createApiKey(
  applicationId: string,
  name: string,
  expiresInDays?: number,
): Promise<{ apiKey: string; metadata: ApplicationApiKey }> {
  return api.createApiKey({ body: { applicationId, name, expiresInDays } });
}

export function deleteApiKey(applicationId: string, apiKeyId: string): Promise<{ success: boolean }> {
  return api.deleteApiKey({ body: { applicationId, apiKeyId } });
}
