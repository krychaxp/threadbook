'use client';

import { useAuth } from './AuthProvider';
import { useThreadBook } from './ThreadBookProvider';
import { ProfileView } from './ProfileView';
import { ProfileReaderFilters } from './ProfileReaderFilters';
import { StreakCard } from './StreakCard';
import { NotificationSettingsCard } from './NotificationSettingsCard';

export function ProfilePageClient() {
  const {
    settings,
    activeBook,
    activeView,
    filter,
    isOffline,
    quota,
    streak,
    cloudSyncStatus,
    triggerCloudSync,
    notify,
    openBook,
    updateSettings,
    changeFilter,
  } = useThreadBook();

  const {
    user,
    loading: authLoading,
    actionPending: authActionPending,
    isConfigured: isSupabaseConfigured,
    signInWithGoogle,
    signOut,
  } = useAuth();

  return (
    <ProfileView
      settings={settings}
      activeBook={activeBook}
      activeView={activeView}
      isOffline={isOffline}
      quota={quota}
      cloudSyncStatus={cloudSyncStatus}
      onTriggerCloudSync={triggerCloudSync}
      auth={{
        user,
        loading: authLoading,
        actionPending: authActionPending,
        isConfigured: isSupabaseConfigured,
        onSignInWithGoogle: signInWithGoogle,
        onSignOut: signOut,
      }}
      onUpdate={updateSettings}
    >
      <StreakCard streak={streak} variant="full" />
      <NotificationSettingsCard
        user={user}
        isOffline={isOffline}
        onNotify={notify}
      />
      <ProfileReaderFilters
        book={activeBook}
        view={activeView}
        filter={filter}
        onChangeFilter={changeFilter}
        onResumeReading={() => {
          if (activeBook) openBook(activeBook.id);
        }}
      />
    </ProfileView>
  );
}
