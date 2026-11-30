import type { ApiKeyMetadataDto, ApplicationDto, BackgroundTaskRunDto, CurrentUserDto } from '@mail-meow/contracts';

/**
 * The wire shapes are the contract's (`@mail-meow/contracts`), so a renamed field
 * fails typecheck here instead of in a browser.
 */
export type ProviderId = ApplicationDto['providerId'];

export type CurrentUser = CurrentUserDto;

export type ConnectedApplication = ApplicationDto;

export type ApplicationApiKey = ApiKeyMetadataDto;

export type BackgroundTaskRun = BackgroundTaskRunDto;

export type SpaView = 'mailboxes' | 'processing' | 'help';
