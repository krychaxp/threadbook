import type { Metadata } from 'next';
import { ProfilePageClient } from '@/components/ProfilePageClient';

export const metadata: Metadata = {
  title: 'Profil — ThreadBook',
  alternates: {
    canonical: '/profile',
  },
};

export default function ProfilePage() {
  return <ProfilePageClient />;
}
