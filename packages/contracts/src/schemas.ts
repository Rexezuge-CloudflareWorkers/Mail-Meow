import { z } from 'zod';

/**
 * The request and response shapes the SPA and the worker share.
 *
 * Provider and status literals are written out here rather than imported from
 * `@mail-meow/shared`: this package is zod and `@rexezuge/contracts` only, so the
 * SPA bundle never reaches a backend package. `test/contracts.test.ts` asserts
 * every list below equals the matching constant in `@mail-meow/shared/constants`,
 * so a provider added there and not here fails a test rather than a request.
 */

const PROVIDER_IDS = ['google-gmail', 'microsoft-outlook', 'amazon-sns'] as const;
const CONNECTION_METHODS = ['oauth2', 'access-keys'] as const;
const APPLICATION_STATUSES = ['draft', 'connected'] as const;
const BACKGROUND_TASK_RUN_STATUSES = ['running', 'success', 'partial_success', 'error', 'skipped'] as const;

/**
Which connection method each provider accepts.
*/
const PROVIDER_CONNECTION_METHOD: Record<(typeof PROVIDER_IDS)[number], (typeof CONNECTION_METHODS)[number]> = {
  'google-gmail': 'oauth2',
  'microsoft-outlook': 'oauth2',
  'amazon-sns': 'access-keys',
};

const UUID_PATTERN: RegExp = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ARN_SNS_PATTERN: RegExp = /^arn:aws:sns:[a-z0-9-]+:\d{12}:[\w.-]+$/;

const UuidSchema = z.string().regex(UUID_PATTERN, 'Value must be a valid UUID.');

const nonEmptyStringSchema = (fieldName: string, maxLength: number = 2048) =>
  z
    .string()
    .min(1, `${fieldName} is required.`)
    .max(maxLength, `${fieldName} must be ${maxLength} characters or less.`)
    .refine((value: string): boolean => value.trim().length > 0, `${fieldName} is required.`);

const ProviderIdSchema = z.enum(PROVIDER_IDS);
const ConnectionMethodSchema = z.enum(CONNECTION_METHODS);

/**
 * The create-application body. Every rule is a refinement on one object, so the
 * whole combination is checked together and the first failing message is the one
 * the caller sees.
 */
const ConnectedApplicationBaseSchema = z
  .object({
    displayName: nonEmptyStringSchema('displayName', 128),
    providerId: ProviderIdSchema,
    connectionMethod: ConnectionMethodSchema,
    clientId: nonEmptyStringSchema('clientId', 512).optional(),
    clientSecret: nonEmptyStringSchema('clientSecret', 2048).optional(),
    accessKeyId: nonEmptyStringSchema('accessKeyId', 128).optional(),
    secretAccessKey: nonEmptyStringSchema('secretAccessKey', 512).optional(),
    topicArn: z.string().regex(ARN_SNS_PATTERN, 'topicArn must be a valid SNS topic ARN.').optional(),
  })
  .refine(
    (input): boolean => PROVIDER_CONNECTION_METHOD[input.providerId] === input.connectionMethod,
    'providerId and connectionMethod are not a supported combination.',
  )
  .refine(
    (input): boolean => input.connectionMethod !== 'oauth2' || Boolean(input.clientId && input.clientSecret),
    'clientId and clientSecret are required for OAuth2 applications.',
  )
  .refine(
    (input): boolean => input.connectionMethod !== 'access-keys' || Boolean(input.accessKeyId && input.secretAccessKey && input.topicArn),
    'accessKeyId, secretAccessKey, and topicArn are required for access-key applications.',
  );

const UpdateApplicationBodySchema = ConnectedApplicationBaseSchema.extend({ applicationId: UuidSchema });

const ApplicationIdBodySchema = z.object({ applicationId: UuidSchema });
const ApplicationIdQuerySchema = z.object({ applicationId: UuidSchema });

const CreateApiKeyBodySchema = z.object({
  applicationId: UuidSchema,
  name: nonEmptyStringSchema('name', 128),
  expiresInDays: z.number().int().min(1, 'expiresInDays must be at least 1.').optional(),
});

const DeleteApiKeyBodySchema = z.object({ applicationId: UuidSchema, apiKeyId: UuidSchema });

const UpdateCurrentUserBodySchema = z.object({ preferredLanguage: nonEmptyStringSchema('preferredLanguage', 16) });

const RunTaskBodySchema = z.object({ taskType: nonEmptyStringSchema('taskType', 64), applicationId: UuidSchema });

const ListTaskRunsQuerySchema = z.object({
  taskType: z.string().optional(),
  applicationId: z.string().optional(),
  status: z.enum(BACKGROUND_TASK_RUN_STATUSES).optional(),
  cursor: z.string().optional(),
});

const CurrentUserSchema = z.object({
  /**
  The stable account id. The address is a mutable attribute of it.
  */
  id: z.string(),
  /**
  The address the account currently signs in with.
  */
  email: z.string(),
  preferredLanguage: z.string().nullable(),
  limits: z.object({
    maxApplicationsPerUser: z.number(),
    maxApiKeysPerApplication: z.number(),
    defaultApiKeyExpiryDays: z.number(),
    maxApiKeyExpiryDays: z.number(),
  }),
});

const ApplicationSchema = z.object({
  applicationId: z.string(),
  userEmail: z.string(),
  displayName: z.string(),
  providerId: ProviderIdSchema,
  connectionMethod: ConnectionMethodSchema,
  status: z.enum(APPLICATION_STATUSES),
  oauth2RedirectUri: z.string(),
  createdAt: z.number(),
  updatedAt: z.number(),
});

const ApiKeyMetadataSchema = z.object({
  apiKeyId: z.string(),
  applicationId: z.string(),
  name: z.string(),
  keyPrefix: z.string(),
  keyLastFour: z.string(),
  createdAt: z.number(),
  expiresAt: z.number(),
  lastUsedAt: z.number().nullable().optional(),
});

const BackgroundTaskRunSchema = z.object({
  runId: z.string(),
  taskType: z.string(),
  applicationId: z.string().nullable(),
  status: z.enum(BACKGROUND_TASK_RUN_STATUSES),
  itemsProcessed: z.number(),
  itemsFailed: z.number(),
  summary: z.string().nullable(),
  details: z.unknown().optional(),
  errorMessage: z.string().nullable().optional(),
  startedAt: z.number(),
  completedAt: z.number().nullable(),
  createdAt: z.number().optional(),
});

// ─── Public delivery and provider callbacks ───

const SendEmailBodySchema = z
  .object({
    to: z.string().email('to must be a valid email address.').max(320),
    subject: nonEmptyStringSchema('subject', 512),
    text: nonEmptyStringSchema('text', 20_000).optional(),
    html: nonEmptyStringSchema('html', 20_000).optional(),
  })
  .refine((input): boolean => Boolean(input.text?.trim() || input.html?.trim()), 'Either text or html is required.');

const SendSnsBodySchema = z.object({
  subject: nonEmptyStringSchema('subject', 100).optional(),
  message: nonEmptyStringSchema('message', 20_000),
});

const OAuth2CallbackQuerySchema = z
  .object({
    code: nonEmptyStringSchema('code', 4096).optional(),
    state: nonEmptyStringSchema('state', 512).optional(),
    error: nonEmptyStringSchema('error', 1024).optional(),
  })
  .refine((input): boolean => Boolean(input.error || (input.code && input.state)), 'OAuth2 callback requires code and state.');

export {
  APPLICATION_STATUSES,
  ApiKeyMetadataSchema,
  ApplicationIdBodySchema,
  ApplicationIdQuerySchema,
  ApplicationSchema,
  BACKGROUND_TASK_RUN_STATUSES,
  BackgroundTaskRunSchema,
  CONNECTION_METHODS,
  ConnectedApplicationBaseSchema,
  CreateApiKeyBodySchema,
  CurrentUserSchema,
  DeleteApiKeyBodySchema,
  ListTaskRunsQuerySchema,
  OAuth2CallbackQuerySchema,
  PROVIDER_IDS,
  PROVIDER_CONNECTION_METHOD,
  RunTaskBodySchema,
  SendEmailBodySchema,
  SendSnsBodySchema,
  UpdateApplicationBodySchema,
  UpdateCurrentUserBodySchema,
  UuidSchema,
};
