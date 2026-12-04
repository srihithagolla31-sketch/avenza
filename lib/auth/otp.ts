/**
 * Phone-number login with a one-time code (OTP).
 *
 * Three ways to deliver the code, picked from the environment:
 *   verify — Twilio Verify (TWILIO_VERIFY_SID + account SID/token): Twilio makes,
 *            sends and checks the code. The recommended production setup.
 *   sms    — no Verify service, but SMS is configured: we make the code, store
 *            only its hash, and text it with the normal Messages API.
 *   demo   — no Twilio: the code is shown on screen. Automatic in development;
 *            on a live site only with OTP_DEMO_MODE=true. Never for real accounts.
 *   off    — live site with none of the above: login is refused.
 *
 * Codes live 5 minutes, allow 5 attempts, and a new one can be requested every
 * 30 seconds. The session is a signed, httpOnly cookie: no accounts table.
 */
import { createHash, createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { sql } from '@/lib/db/client';
import { smsConfigured, toE164 } from '@/lib/notify/sms';
import { ensureOtpTable as createOtpTable } from '@/lib/db/otpTable';

export const USER_COOKIE = 'avenza_user';
const SESSION_DAYS = 30;
const CODE_TTL_MS = 5 * 60_000;
const RESEND_MS = 30_000;
const MAX_ATTEMPTS = 5;

export type OtpMode = 'verify' | 'sms' | 'demo' | 'off';

export function otpMode(): OtpMode {
  if (process.env.TWILIO_VERIFY_SID && process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN) return 'verify';
  if (smsConfigured()) return 'sms';
  // Showing the code on screen lets anyone log in as any number, so on a live
  // site it must be switched on deliberately (OTP_DEMO_MODE=true).
  if (process.env.NODE_ENV !== 'production' || process.env.OTP_DEMO_MODE === 'true') return 'demo';
  return 'off';
}

function secret(): string {
  return process.env.SESSION_SECRET || process.env.ADMIN_KEY || 'avenza-dev-only-secret';
}

const hash = (phone: string, code: string) => createHash('sha256').update(`${secret()}|${phone}|${code}`).digest('hex');
const sign = (v: string) => createHmac('sha256', secret()).update(`avenza-user-v1|${v}`).digest('hex');

function same(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** E.164 for any Indian 10-digit or international number, else null. */
export function normalisePhone(raw: string): string | null {
  return toE164(raw.trim());
}

export { prettyPhoneClient as prettyPhone } from '@/components/auth/phone';

let ready: Promise<unknown> | null = null;
function ensureOtpTable() {
  ready ??= createOtpTable(sql).catch((e) => {
    ready = null;
    throw e;
  });
  return ready;
}

function twilioAuth() {
  return `Basic ${Buffer.from(`${process.env.TWILIO_ACCOUNT_SID}:${process.env.TWILIO_AUTH_TOKEN}`).toString('base64')}`;
}

async function twilio(url: string, body: Record<string, string>) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { authorization: twilioAuth(), 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(body),
    signal: AbortSignal.timeout(8000),
  });
  const data = (await res.json().catch(() => ({}))) as { status?: string; message?: string };
  if (!res.ok) console.error(`[otp] Twilio ${res.status}: ${data.message ?? ''}`);
  return { ok: res.ok, status: data.status };
}

export type StartResult = { ok: true; phone: string; mode: OtpMode; demoCode?: string } | { ok: false; error: string };

export async function startOtp(raw: string): Promise<StartResult> {
  const phone = normalisePhone(raw);
  if (!phone) return { ok: false, error: 'Enter a valid mobile number, e.g. 98765 43210.' };
  const mode = otpMode();
  if (mode === 'off') return { ok: false, error: 'Login by OTP isn’t set up on this site yet.' };
  await ensureOtpTable();

  const [prev] = await sql<{ created_at: Date }[]>`SELECT created_at FROM otp_codes WHERE phone = ${phone}`;
  if (prev && Date.now() - prev.created_at.getTime() < RESEND_MS) {
    return { ok: false, error: 'A code was just sent. Wait 30 seconds before asking again.' };
  }

  if (mode === 'verify') {
    // Twilio holds the code; we keep a row only for the resend timer.
    await sql`INSERT INTO otp_codes (phone, code_hash, expires_at) VALUES (${phone}, 'twilio-verify', now() + interval '5 minutes')
              ON CONFLICT (phone) DO UPDATE SET code_hash = EXCLUDED.code_hash, attempts = 0, created_at = now(), expires_at = EXCLUDED.expires_at`;
    const r = await twilio(`https://verify.twilio.com/v2/Services/${encodeURIComponent(process.env.TWILIO_VERIFY_SID!)}/Verifications`, { To: phone, Channel: 'sms' });
    return r.ok ? { ok: true, phone, mode } : { ok: false, error: "Couldn't send the code. Check the number and try again." };
  }

  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  await sql`INSERT INTO otp_codes (phone, code_hash, expires_at) VALUES (${phone}, ${hash(phone, code)}, ${new Date(Date.now() + CODE_TTL_MS)})
            ON CONFLICT (phone) DO UPDATE SET code_hash = EXCLUDED.code_hash, attempts = 0, created_at = now(), expires_at = EXCLUDED.expires_at`;

  if (mode === 'sms') {
    const sid = process.env.TWILIO_ACCOUNT_SID!;
    const r = await twilio(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
      To: phone,
      From: process.env.TWILIO_FROM!,
      Body: `${code} is your Avenza Cinemas login code. It expires in 5 minutes. Don't share it with anyone.`,
    });
    return r.ok ? { ok: true, phone, mode } : { ok: false, error: "Couldn't send the code. Check the number and try again." };
  }
  return { ok: true, phone, mode, demoCode: code };
}

export type CheckResult = { ok: true } | { ok: false; error: string };

export async function checkOtp(phone: string, rawCode: string): Promise<CheckResult> {
  const code = rawCode.replace(/\D/g, '');
  if (code.length !== 6) return { ok: false, error: 'Enter the 6-digit code.' };
  await ensureOtpTable();

  const [row] = await sql<{ code_hash: string; attempts: number; expires_at: Date }[]>`
    UPDATE otp_codes SET attempts = attempts + 1 WHERE phone = ${phone}
    RETURNING code_hash, attempts, expires_at`;
  if (!row || row.expires_at.getTime() < Date.now()) return { ok: false, error: 'That code has expired. Ask for a new one.' };
  if (row.attempts > MAX_ATTEMPTS) return { ok: false, error: 'Too many wrong tries. Ask for a new code.' };

  let good: boolean;
  if (row.code_hash === 'twilio-verify') {
    const r = await twilio(`https://verify.twilio.com/v2/Services/${encodeURIComponent(process.env.TWILIO_VERIFY_SID!)}/VerificationCheck`, { To: phone, Code: code });
    good = r.ok && r.status === 'approved';
  } else {
    good = same(row.code_hash, hash(phone, code));
  }
  if (!good) return { ok: false, error: `Wrong code. ${Math.max(0, MAX_ATTEMPTS - row.attempts)} tries left.` };

  await sql`DELETE FROM otp_codes WHERE phone = ${phone}`;
  await setSession(phone);
  return { ok: true };
}

async function setSession(phone: string) {
  const exp = Date.now() + SESSION_DAYS * 86_400_000;
  const v = `${phone}.${exp}`;
  (await cookies()).set(USER_COOKIE, `${v}.${sign(v)}`, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_DAYS * 86_400,
  });
}

/** The signed-in phone number (E.164), or null. */
export async function currentUser(): Promise<string | null> {
  const raw = (await cookies()).get(USER_COOKIE)?.value ?? '';
  const [phone, exp, sig] = raw.split('.');
  if (!phone || !exp || !sig) return null;
  if (!same(sig, sign(`${phone}.${exp}`)) || Number(exp) < Date.now()) return null;
  return phone;
}

export async function signOut() {
  (await cookies()).delete(USER_COOKIE);
}
