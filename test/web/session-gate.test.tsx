import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SpaApp from '~/SpaApp';

/**
 * SpaApp's session gate is the kit's `LocalizedCurrentUserGate` over the real `useCurrentUser` and the real
 * `/user/me` request, so these drive it with a stubbed `fetch`: sign-in on 401/403 only, a retry screen for any other
 * failure, and the shell on success. A 503 used to show the sign-in screen.
 */
const ME = {
  id: 'u-1',
  email: 'user@example.com',
  preferredLanguage: 'en',
  limits: { maxApplicationsPerUser: 5, maxApiKeysPerApplication: 5, defaultApiKeyExpiryDays: 30, maxApiKeyExpiryDays: 365 },
};

const json = (body: unknown, status = 200): Response => Response.json(body, { status, headers: { 'content-type': 'application/json' } });

const failure = (type: string, message: string, status: number): Response => json({ Exception: { Type: type, Message: message } }, status);

/** Answers `/user/me` from the queue (the last entry repeats); every other request is an empty list. */
function stubFetch(...meResponses: Array<() => Response>) {
  let call = 0;
  const fetchMock = vi.fn(async (input: string) => {
    const url = input;
    if (url === '/user/me') return (meResponses[Math.min(call++, meResponses.length - 1)] ?? (() => json(ME)))();
    if (url.startsWith('/user/application/api-keys')) return json({ apiKeys: [] });
    return json({ applications: [], runs: [] });
  });
  vi.stubGlobal('fetch', fetchMock);
  return { meCalls: () => fetchMock.mock.calls.filter(([input]) => input === '/user/me').length };
}

describe('SpaApp session gate', () => {
  beforeEach(() => {
    globalThis.history.replaceState(null, '', '/user/');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    [401, 'Unauthorized'],
    [403, 'Forbidden'],
  ])('shows the sign-in screen on a %i', async (status, type) => {
    stubFetch(() => failure(type, 'no session', status));
    render(<SpaApp />);

    expect(await screen.findByRole('button', { name: /Authenticate With Cloudflare Zero Trust/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
  });

  it('shows a retry screen, not the sign-in screen, on a 503', async () => {
    stubFetch(() => failure('ServiceUnavailable', 'try later', 503));
    render(<SpaApp />);

    expect(await screen.findByRole('button', { name: 'Retry' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Authenticate/i })).not.toBeInTheDocument();
  });

  it('calls /user/me again on retry and renders the shell once it succeeds', async () => {
    const { meCalls } = stubFetch(
      () => failure('ServiceUnavailable', 'try later', 503),
      () => json(ME),
    );
    render(<SpaApp />);

    await userEvent.click(await screen.findByRole('button', { name: 'Retry' }));

    await waitFor(() => expect(screen.getByText('user@example.com')).toBeInTheDocument());
    expect(meCalls()).toBe(2);
    expect(screen.queryByRole('button', { name: 'Retry' })).not.toBeInTheDocument();
  });

  it('renders the shell when the account loads', async () => {
    stubFetch(() => json(ME));
    render(<SpaApp />);

    expect(await screen.findByText('user@example.com')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Authenticate|Retry/i })).not.toBeInTheDocument();
  });
});
