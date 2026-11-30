# Mail-Meow — Background Worker

Scope: `apps/background/**`. Parent index: `../../AGENTS.md`.

- `CronTasksWorker.ts` — the kit's `CronTasksDurableObject` (`CRON_TASKS`, instance `global`). Single-flight, the `already_running` 202 answer, the 15-minute run-age expiry (a wedged run is abandoned so the cron cannot stall) and the phases-in-order, tasks-settled-together loop are the kit's; this class only names the registry. A task that fails does not stop the later phase, but the run answers 500 `failed` once every phase has settled (count-only, never the caught value). It is not `swallowErrors`: the old per-task swallow existed because the previous fan-out was `Promise.all`.
  - Phase 1 (parallel): `OAuth2AccessTokenRefreshTask`
  - Phase 2 (parallel): `BackgroundTaskRunPruningTask`
- Tasks call `createRequestScope(env)` from `@mail-meow/backend-services/composition` and resolve with `scope.get(Tokens.OAuth2AccessTokenService)` etc. Never `new XService(...)`. Config comes from `scope.get(Tokens.Config)` (an `AppConfigReader`) rather than raw env reads.
- `scheduled/TaskRegistry.ts` — `createTaskRegistry()`, the cron table as a fresh `@rexezuge/runtime` `TaskRegistry` per run. Fresh because `IScheduledTask` captures the invocation's `env` on the instance (so its run-recorder factory can reach `DB`); a module-level instance would carry one run's `env` into the next.
- `scheduled/MailMeowScheduledTask.ts` (exported as `IScheduledTask`) — `@rexezuge/runtime`'s `AbstractScheduledTask`, binding the kit's four seams to this repo: `describeFailure` (sanitize before persisting — see below), `createRunRecorder` (the `BackgroundTaskRunDAO`), and `handle` (captures the invocation's `env`). It rethrows after recording a failure, which is what makes the cron run report `failed`.
- `BackgroundTaskRunPruningTask` — the kit's `AbstractPruningTask` (`retentionDays`, `createTarget`) over the kit `BackgroundTaskRunDAO.deleteOlderThan`, which never deletes a `running` row. Batch size 500, at most 20 batches per run; the summary's `details.stoppedBy` says why it stopped. The same DAO also lists runs for a user (`listForUser`, this repo's one addition).
- `OAuth2TokenRefreshWorker.ts` — DO for token refresh and auth-code exchange (per-application `idFromName`, `runExclusive` serialization).
- A per-item failure inside a task must record **why**, sanitized. `OAuth2AccessTokenRefreshTask` collects `applicationId: <sanitized reason>` per failure, logs it, and puts the first `MAX_REPORTED_FAILURES` (3) in both `summary` and a structured `details.failures`. It previously used a bare `catch {}` and reported only that an application failed, which made a revoked grant, an expired refresh token, and a provider outage indistinguishable in the record an operator reads. One bad mailbox must not abort the tick — keep going and count the rest.
- Error logging: never pass a caught error object to a `console.*` sink. Log a static context tag (task name, application ID) plus `ErrorSanitizationUtil.sanitizeErrorForLogging(error)` — the redacted `name: message` pair. A raw provider error can carry an `Authorization` header, an auth code, or a token-in-URL. The sanitizer's `.replaceAll` acts as a CodeQL `js/clear-text-logging` masking barrier, which is why the call must be the sanitizer and not a hand-rolled redaction.
- **The same redaction applies to text persisted to D1 and read back through `GET /user/processing/task-runs`.** That is what `IScheduledTask.describeFailure` is for: the kit's default is the error's own message, which is right for a console log and wrong for a row a user reads back. It produces a run record carrying a provider's bearer token and hands it to whoever loads the task-runs screen.

## Background Task Visibility

`ProcessingView` (`apps/web/src/components/views/`) exposes cron task run history. Routes:

- `GET /user/processing/task-runs` — `BackgroundTaskRunDAO`
- `POST /user/processing/run-task` — manual trigger via `ProcessingService` (only `oauth2_refresh`)

Retention: `BACKGROUND_TASK_RUN_RETENTION_DAYS` (default 30), pruned by `BackgroundTaskRunPruningTask`.
