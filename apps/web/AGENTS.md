# Mail-Meow — Web SPA

Scope: `apps/web/**`. Parent index: `../../AGENTS.md`.

Vite React SPA served at `/user`.

## Layout

- `src/SpaApp.tsx` — composition shell. Owns the view state and composes hooks;
  `components/layout/SpaViewRouter.tsx` performs the view switch.
- `src/components/views/` — `MailboxesView`, `ProcessingView`, `HelpView`.
- `src/components/mailboxes/` — `ApplicationForm`.
- `src/components/shared/` — `Header` (which renders the kit's `LanguageSelector`), `Notice`, `StatusBadge`.
  The session gate is the kit's `LocalizedCurrentUserGate` (`@rexezuge/web/i18n`) around the shell in `SpaApp`: the sign-in screen on a 401/403 only, a retry screen (calling `reload`) on any other error, the loading state, then the children. Its labels are the kit's, so the app has no locale keys for it (`test/web/session-gate.test.tsx`).
- `src/hooks/` — `useApplications`, `useApiKeys`, `useProcessing`, `useMailboxes`. The kit's `useCurrentUser`, `useSpaLanguage`, `useResource` and `useNotice` (from `@rexezuge/web`) replaced the local copies.
- `src/lib/` — `api.ts` (the contract client over the kit's `createApiClient`: same-origin, D1 bookmark round-trip built in), `format.ts`, `locale.ts`, `providers.ts`,
  `constants.ts`, `utils.ts`.
- `src/services/` — thin wrappers over the contract client (`applicationService`, `processingService`, `userService`). The wire shapes are `@mail-meow/contracts`' (`src/types.ts` aliases them), so a renamed field fails typecheck here, not in a browser.
- `src/i18n.ts` — `createSpaI18n` (the kit's): English eager, the other eleven lazy, one chunk per locale. Tag resolution is the kit's; `zh-HK` / `zh-Hant-TW` resolve to `zh-TW`.

## `@rexezuge/web` — what was adopted, and what deliberately was not

Adopted: **`useNotice`**, **`useCurrentUser`**, **`useSpaLanguage`**, **`useResource`**, **`createSpaI18n`**, the API and contract clients and **`LanguageSelector`** (behaviour, not chrome). `useNotice` was the first: a pure behavioural win — the local copy leaked its
`setTimeout` on unmount and re-fired one notice's dismissal while another was on screen.

**The visual layer stays local.** `Button`, `Card`, `Badge`, `Input` are built from literal
`#hex` colours, while the kit's equivalents read the CSS custom properties in
`@rexezuge/web`'s token set (`--color-surface-1`, `--color-text-primary`, …). Adopting a kit
component means adopting its whole token set in one go — a mixed element set shows a visible
seam — so it is one deliberate change rather than a file-by-file drift. `globals.css` here has
no `@source` for the kit **because the kit renders nothing in this SPA**; if a kit control is
adopted, add one, or it ships unstyled and silently.

## Async Data

Use the kit's `useResource((signal) => load(signal), deps)` for any loader. It records the error (an `Error`, a `ServiceError` with `status` from the API client) instead of letting it escape, aborts a stale run, and exposes `error`, so a new hook cannot forget the failure branch.

This exists because three call sites each got it wrong: `useProcessing` swallowed its failure with `.catch(() => undefined)`, so a stopped cron rendered "no task runs yet" — identical to an empty history — and `SpaApp` treated a transient application-list failure as an authentication failure, bouncing an already-admitted user to the Unauthorized screen.

**A loader must reject on failure, never resolve to an empty list.** An empty list and a failed fetch are different states and the UI has to be able to tell them apart.

## Frontend Internationalization

SPA UI strings live in `src/locales/<tag>/translation.json` (12 locales: `en`, `de`, `fr`,
`es`, `it`, `nl`, `pt`, `pl`, `ja`, `zh-CN`, `zh-TW`, `ko`) consumed via `useTranslation()`
(`t('ns.key', 'English Default')` — always pass the English default so a missing key still
renders).

- Add the key + English default to `en/translation.json` first, then mirror it into the other
  11 files in the same key order. Validate with `pnpm run validate:locales` (`rexezuge locales validate --base en --call-sites apps/web/src`), which
  runs in CI and checks **both** parity and usage. The usage check is what catches a key the code
  calls but no locale defines — such a key does not fail anything, it silently renders the
  English default in every language. The validator also resolves the `nav.${view}` template key in `Header`.
- Lazy loading: `src/i18n.ts` code-splits per-locale chunks; never statically import a
  non-English locale (only `en` is static — importing another breaks code-splitting).
- Detection precedence: backend `preferredLanguage` > `localStorage('mail-meow-lng')` >
  `navigator.language` > `en`. `SpaApp` applies it and keeps `<html lang>` in sync.
- **Script subtags matter.** `normalizeLanguage` reads the script and region before falling
  back to the base language, because both Chinese variants ship and they are not
  interchangeable. Note the region search must skip index 0: `zh` is itself two letters, and
  matching it as the region silently routed every Traditional tag to `zh-CN`.
- Dates/numbers: `lib/format.ts` helpers take an optional `lng`; ad-hoc `toLocale*()` must
  pass an explicit locale, never rely on the ambient default.
- API error `Message` strings stay English (the `Type` code is the stable contract);
  translate display-side only. There is no backend string catalogue.

## Web UI Text Conventions

**English-source** user-visible text in `apps/web/` must use **Title Case**: button labels,
headings, card titles, section headers, form labels, placeholders, empty-state messages,
toasts, confirm dialogs, `aria-label`, `<option>` text. Translations use each language's
natural casing; Title Case is English-only.

**Never hardcode ALL CAPS in JSX.** Use CSS (`uppercase` Tailwind) instead.

## Accessibility

Not optional — regressions here are invisible in review and untestable without the jsdom
project.

- Transient messages need `role="alert"` (errors) or `role="status"` (successes) plus
  `aria-live`. A plain `div` is announced by nothing.
- Do not wrap a control in a `<label>` if the control already has an `aria-label`; that is
  nested labels. The kit's `LanguageSelector` takes its accessible name as a prop and `Header` renders
  the visible label as a sibling.
- Every input needs a real `<label>` or `aria-label` — a placeholder is not one.
- Tables need `<caption>` (or `aria-label`) and `scope="col"` on every `<th>`.
- Selection and current state must not be conveyed by colour alone: use `aria-current`,
  `aria-pressed`, or `aria-expanded`.
- Anything that hides content on small screens needs a control that reveals it.
- Destructive actions ask for confirmation.
- Loading regions carry `aria-busy` and a text alternative, not just a spinner.

## Testing

`vitest.config.mts` defines a `web` project (jsdom + React Testing Library) for
`test/web/**/*.test.{ts,tsx}`. See `docs/agents/testing/AGENTS.md`. Import app code through
the `~` alias.
