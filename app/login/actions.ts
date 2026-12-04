'use server';

import { redirect } from 'next/navigation';
import { checkOtp, normalisePhone, signOut, startOtp, type OtpMode } from '@/lib/auth/otp';

export interface LoginState {
  step: 'phone' | 'code';
  phone?: string;
  mode?: OtpMode;
  demoCode?: string;
  error?: string;
  next?: string;
}

/** Only same-site paths, so the login page can't be used to bounce people elsewhere. */
const safeNext = (v: FormDataEntryValue | null) => {
  const s = String(v ?? '/tickets');
  return s.startsWith('/') && !s.startsWith('//') ? s : '/tickets';
};

export async function loginAction(prev: LoginState, form: FormData): Promise<LoginState> {
  const next = safeNext(form.get('next'));
  const intent = form.get('intent');

  if (intent === 'change') return { step: 'phone', next };

  if (intent === 'send' || intent === 'resend') {
    const raw = intent === 'resend' ? prev.phone ?? '' : String(form.get('phone') ?? '');
    const r = await startOtp(raw);
    if (!r.ok) return { ...prev, step: intent === 'resend' ? 'code' : 'phone', error: r.error, next };
    return { step: 'code', phone: r.phone, mode: r.mode, demoCode: r.demoCode, next };
  }

  const phone = normalisePhone(prev.phone ?? '');
  if (!phone) return { step: 'phone', error: 'Enter your mobile number first.', next };
  const r = await checkOtp(phone, String(form.get('code') ?? ''));
  if (!r.ok) return { ...prev, error: r.error, next };
  redirect(next);
}

export async function logoutAction() {
  await signOut();
  redirect('/');
}
