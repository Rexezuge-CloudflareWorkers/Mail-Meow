import { openSession } from '@rexezuge/d1';

/**
 * Swap a `DB` binding for a session-bound one.
 *
 * `D1Database.withSession` pins every subsequent query to one replica (or to a
 * bookmark), which is what makes a request's reads and writes see one
 * consistent snapshot. The API worker's session and its `x-d1-bookmark` header
 * round-trip are the kit's `createApiApp`; the background workers (a cron task
 * or a Durable Object is not a request, so there is no bookmark to continue)
 * open a `first-primary` session through the kit's `openSession` instead.
 *
 * This lives in `backend-runtime` rather than `backend-data` because it wraps a
 * *binding*, not data access, and so every layer may use it.
 *
 * The session type is narrower than `D1Database` — it drops the session-only
 * methods — so the env is retyped rather than cast, and a `DB` handed to this
 * function is not usable as a session afterwards.
 */
type D1SessionEnv<TEnv extends { DB: D1Database }> = Omit<TEnv, 'DB'> & {
  DB: D1DatabaseSession;
};

function createD1SessionEnv<TEnv extends { DB: D1Database }>(env: TEnv): D1SessionEnv<TEnv> {
  return {
    ...env,
    DB: openSession(env.DB, null),
  };
}

export { createD1SessionEnv };
export type { D1SessionEnv };
// Re-exported rather than re-declared: a session and a database both satisfy it, and it is the type the DAOs take.
export type { D1Queryable } from '@rexezuge/d1';
