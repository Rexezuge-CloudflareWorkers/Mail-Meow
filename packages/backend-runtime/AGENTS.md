# Mail-Meow — backend-runtime

Scope: `packages/backend-runtime/**`. Parent index: `../../AGENTS.md`.

See root `AGENTS.md` Index and `docs/agents/runtime/AGENTS.md` for layer rules. Layer 1: may import Layer 0 and `@rexezuge/*`, nothing higher.

## Worker bases and error logging

`base/index.ts` re-exports `@rexezuge/runtime`'s `AbstractEntrypointWorker` and `AbstractDurableObjectWorker`. Both used to be subclasses whose only job was to override `reportUnhandled` with a redacting sink; the kit's default now logs the static message plus the error's class name and code (never the message, the stack or the value), so there is nothing left to override. Do not re-add a subclass that logs the caught value: every path here can carry a provider `Authorization` header or a token in a URL. `test/runtime/adoption.test.ts` pins that the default keeps a secret out of the log.

`base/D1SessionEnv.ts` — `createD1SessionEnv` (a `first-primary` session for a background invocation, via the kit's `openSession`), `D1Queryable`, `D1SessionEnv`. It wraps a binding rather than doing data access, so it lives here where every layer may use it. The API worker's session and `x-d1-bookmark` round-trip are the kit's `createApiApp`, not this helper.

`@rexezuge/shared` sits below every layer, so importing the sanitizer or `logError` carries no direction violation. Do not log a raw error object from any subclass or from `config/AppConfig.ts`.
