import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import Unauthorized from './components/shared/Unauthorized';
import Header from './components/shared/Header';
import Notice from './components/shared/Notice';
import SpaViewRouter from './components/layout/SpaViewRouter';
import MailboxesView from './components/views/MailboxesView';
import ProcessingView from './components/views/ProcessingView';
import HelpView from './components/views/HelpView';
import { useCurrentUser, useNotice, useSpaLanguage } from '@rexezuge/web';
import type { Notice as NoticeData } from '@rexezuge/web';
import { useMailboxes } from './hooks/useMailboxes';
import { useApiKeys } from './hooks/useApiKeys';
import type { SpaView } from './types';
import { providerMethod } from './lib/providers';
import { apiClient } from './lib/api';
import { spaI18n } from './i18n';
import * as appSvc from './services/applicationService';
import { updatePreferredLanguage } from './services/userService';
import type { CurrentUser } from './types';

/**
 * Reads the OAuth2 result the callback redirected back with.
 *
 * The message is translated via `t()`: these strings were hardcoded English
 * while `notice.oauthConnected` / `notice.oauthFailed` sat translated in all
 * twelve locale files and were never called, so the one notice a user sees
 * immediately after connecting a mailbox was the only untranslated message in
 * the app. The provider's own `message` is still passed through when present,
 * since it is diagnostic text the provider chose to send.
 */
function getInitialNotice(t: TFunction): NoticeData | null {
  const params = new URLSearchParams(location.search);
  if (params.get('oauth2') === 'connected') {
    return { kind: 'success', message: t('notice.oauthConnected', 'OAuth2 Connection Completed.') };
  }
  if (params.get('oauth2') === 'error') {
    return { kind: 'error', message: params.get('message') || t('notice.oauthFailed', 'OAuth2 Connection Failed.') };
  }
  return null;
}

export default function SpaApp() {
  const { t, i18n } = useTranslation();
  const [view, setView] = useState<SpaView>('mailboxes');
  const [isBusy, setIsBusy] = useState(false);
  const { notice, showNotice } = useNotice({ initial: getInitialNotice(t) });
  // Any failure to read the account renders the sign-in screen, as it always has: Access fronts every `/user/*`
  // request, so a 401 or 403 is the common failure and the screen offers the way back.
  const { user, loading: userLoading } = useCurrentUser<CurrentUser>(apiClient);
  const mailboxes = useMailboxes({ setIsBusy, showNotice });
  const {
    applications,
    selectedApplicationId,
    setSelectedApplicationId,
    selectedApplication,
    applicationForm,
    setApplicationForm,
    loadApplications,
    resetForm,
    editApplication,
  } = mailboxes;
  const { apiKeys, keyName, setKeyName, keyExpiryDays, setKeyExpiryDays, createdApiKey, setCreatedApiKey, loadApiKeys } = useApiKeys();
  const {
    language,
    status: languageStatus,
    pending: languagePending,
    changeLanguage,
  } = useSpaLanguage({
    preferred: user?.preferredLanguage,
    supported: spaI18n.supported,
    storageKey: spaI18n.storageKey,
    runtime: spaI18n,
    persist: updatePreferredLanguage,
  });

  useEffect(() => {
    if (languageStatus === 'error') showNotice('error', 'Unable To Load Language.');
  }, [languageStatus, showNotice]);

  const handleLanguageChange = useCallback(
    (tag: string) => {
      void changeLanguage(tag).then((saved) => {
        if (!saved) showNotice('error', 'Unable To Save Language.');
      });
    },
    [changeLanguage, showNotice],
  );

  useEffect(() => {
    if (!user) return;
    loadApplications().catch((error: unknown) => {
      // A failure listing applications is not an authentication failure. This
      // used to call setAuthorized(false), bouncing an already-authenticated
      // user to the Unauthorized screen with no error shown at all.
      showNotice('error', error instanceof Error ? error.message : t('notice.loadFailed', 'Load Failed'));
    });
  }, [user, loadApplications, showNotice, t]);

  useEffect(() => {
    // `t` is deliberately not a dependency: its identity changes on every locale
    // switch, which refetched the whole API-key list each time the user changed
    // language.
    void loadApiKeys(selectedApplicationId).catch((error: unknown) =>
      showNotice('error', error instanceof Error ? error.message : t('notice.loadFailed', 'Load Failed')),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- see above
  }, [loadApiKeys, selectedApplicationId, showNotice]);

  const saveApplication = useCallback(async () => {
    setIsBusy(true);
    try {
      const connectionMethod = providerMethod[applicationForm.providerId];
      const payload =
        connectionMethod === 'oauth2'
          ? {
              displayName: applicationForm.displayName,
              providerId: applicationForm.providerId,
              connectionMethod,
              clientId: applicationForm.clientId,
              clientSecret: applicationForm.clientSecret,
            }
          : {
              displayName: applicationForm.displayName,
              providerId: applicationForm.providerId,
              connectionMethod,
              accessKeyId: applicationForm.accessKeyId,
              secretAccessKey: applicationForm.secretAccessKey,
              topicArn: applicationForm.topicArn,
            };
      const { applicationId } = applicationForm;
      const data = applicationId ? await appSvc.updateApplication({ ...payload, applicationId }) : await appSvc.createApplication(payload);
      showNotice(
        'success',
        applicationForm.applicationId
          ? t('notice.applicationUpdated', 'Application Updated.')
          : t('notice.applicationCreated', 'Application Created.'),
      );
      resetForm();
      await loadApplications();
      setSelectedApplicationId(data.application.applicationId);
    } catch (error) {
      showNotice('error', error instanceof Error ? error.message : t('notice.saveFailed', 'Unable To Save Application.'));
    } finally {
      setIsBusy(false);
    }
  }, [applicationForm, loadApplications, resetForm, setSelectedApplicationId, showNotice, t]);

  const deleteApplication = useCallback(
    async (applicationId: string) => {
      setIsBusy(true);
      try {
        await appSvc.deleteApplication(applicationId);
        showNotice('success', t('notice.applicationDeleted', 'Application Deleted.'));
        setSelectedApplicationId('');
        await loadApplications();
      } catch (error) {
        showNotice('error', error instanceof Error ? error.message : t('notice.deleteFailed', 'Unable To Delete Application.'));
      } finally {
        setIsBusy(false);
      }
    },
    [loadApplications, setSelectedApplicationId, showNotice, t],
  );

  const startOAuth2 = useCallback(
    async (applicationId: string) => {
      setIsBusy(true);
      try {
        const data = await appSvc.createOAuth2Authorization(applicationId);
        location.assign(data.authorizationUrl);
      } catch (error) {
        showNotice('error', error instanceof Error ? error.message : t('notice.oauthStartFailed', 'Unable To Start OAuth2.'));
        setIsBusy(false);
      }
    },
    [showNotice, t],
  );

  const copyOAuth2RedirectUri = useCallback(
    async (redirectUri?: string) => {
      if (!redirectUri) return;
      try {
        await navigator.clipboard.writeText(redirectUri);
        showNotice('success', t('notice.redirectCopied', 'OAuth2 Redirect URI Copied.'));
      } catch {
        showNotice('error', t('notice.copyFailed', 'Unable To Copy OAuth2 Redirect URI.'));
      }
    },
    [showNotice, t],
  );

  const createApiKey = useCallback(async () => {
    if (!selectedApplicationId) return;
    setIsBusy(true);
    try {
      const data = await appSvc.createApiKey(selectedApplicationId, keyName, keyExpiryDays ? Number(keyExpiryDays) : undefined);
      setCreatedApiKey(data.apiKey);
      setKeyName('');
      setKeyExpiryDays('');
      await loadApiKeys(selectedApplicationId);
      showNotice('success', t('notice.apiKeyCreated', 'API Key Created.'));
    } catch (error) {
      showNotice('error', error instanceof Error ? error.message : t('notice.apiKeyCreateFailed', 'Unable To Create API Key.'));
    } finally {
      setIsBusy(false);
    }
  }, [selectedApplicationId, keyName, keyExpiryDays, loadApiKeys, setCreatedApiKey, setKeyExpiryDays, setKeyName, showNotice, t]);

  const deleteApiKey = useCallback(
    async (apiKeyId: string) => {
      if (!selectedApplicationId) return;
      setIsBusy(true);
      try {
        await appSvc.deleteApiKey(selectedApplicationId, apiKeyId);
        await loadApiKeys(selectedApplicationId);
        showNotice('success', t('notice.apiKeyDeleted', 'API Key Deleted.'));
      } catch (error) {
        showNotice('error', error instanceof Error ? error.message : t('notice.apiKeyDeleteFailed', 'Unable To Delete API Key.'));
      } finally {
        setIsBusy(false);
      }
    },
    [selectedApplicationId, loadApiKeys, showNotice, t],
  );

  if (userLoading) {
    return (
      <div className="min-h-screen bg-[#101319] text-white flex items-center justify-center">
        <div className="h-12 w-12 rounded-full border-2 border-[#6ee7b7] border-t-transparent animate-spin" />
      </div>
    );
  }

  if (!user) {
    return <Unauthorized />;
  }

  return (
    <div className="min-h-screen bg-[#101319] text-[#f3f4f6]">
      <Header
        user={user}
        view={view}
        onViewChange={setView}
        language={languageStatus === 'error' ? 'unknown' : language}
        onLanguageChange={handleLanguageChange}
        languageDisabled={languagePending || languageStatus !== 'ready'}
      />
      <Notice notice={notice} />
      <SpaViewRouter
        view={view}
        views={{
          mailboxes: (
            <MailboxesView
              user={user}
              applications={applications}
              selectedApplicationId={selectedApplicationId}
              onSelectApplication={setSelectedApplicationId}
              selectedApplication={selectedApplication}
              applicationForm={applicationForm}
              setApplicationForm={setApplicationForm}
              onSaveApplication={saveApplication}
              onResetForm={resetForm}
              onEditApplication={editApplication}
              onDeleteApplication={deleteApplication}
              onStartOAuth2={startOAuth2}
              onCopyRedirectUri={copyOAuth2RedirectUri}
              apiKeys={apiKeys}
              keyName={keyName}
              setKeyName={setKeyName}
              keyExpiryDays={keyExpiryDays}
              setKeyExpiryDays={setKeyExpiryDays}
              createdApiKey={createdApiKey}
              onCreateApiKey={createApiKey}
              onDeleteApiKey={deleteApiKey}
              isBusy={isBusy || languagePending}
              lng={i18n.resolvedLanguage ?? language}
            />
          ),
          processing: <ProcessingView lng={i18n.resolvedLanguage ?? language} />,
          help: <HelpView />,
        }}
      />
    </div>
  );
}
