import { api } from '../lib/api';

/**
 * Saves the language the user picked. Resolves once the server has it; a
 * rejection is the caller's cue to keep showing the previous language.
 */
export async function updatePreferredLanguage(preferredLanguage: string): Promise<void> {
  await api.updateCurrentUser({ body: { preferredLanguage } });
}
