import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import LoginForm from '@/components/auth/LoginForm';
import { currentUser } from '@/lib/auth/otp';

export const metadata: Metadata = { title: 'Log in — Avenza Cinemas' };
export const dynamic = 'force-dynamic';

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  const target = next && next.startsWith('/') && !next.startsWith('//') ? next : '/tickets';
  if (await currentUser()) redirect(target);
  return (
    <div className="mx-auto max-w-sm py-6">
      <p className="text-sm font-medium text-teal-700">Avenza Cinemas · Bangalore</p>
      <h1 className="mt-1 text-2xl font-semibold tracking-tight">Log in with your mobile</h1>
      <p className="mt-1 text-slate-600">No password. We’ll text you a one-time code. Your tickets then follow you to any device.</p>
      <LoginForm next={target} />
    </div>
  );
}
