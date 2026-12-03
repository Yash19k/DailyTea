import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { AdminLoginForm } from '@/components/admin/login-form';
import { hasAdminSession } from '@/lib/admin-session';

export const metadata: Metadata = {
  title: 'Admin login',
  robots: { index: false, follow: false },
};

export default async function AdminLoginPage() {
  if (await hasAdminSession()) redirect('/admin');
  return (
    <div className="mx-auto mt-10 max-w-sm">
      <h1 className="text-2xl font-semibold">Admin</h1>
      <p className="mt-1 text-sm text-muted">
        Paste the <code className="font-mono">ADMIN_TOKEN</code>. You stay logged in on this device
        for 7 days.
      </p>
      <AdminLoginForm />
    </div>
  );
}
