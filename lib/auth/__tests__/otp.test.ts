import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

// A stand-in for Next's per-request cookie store.
const jar = new Map<string, string>();
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (k: string) => (jar.has(k) ? { value: jar.get(k)! } : undefined),
    set: (k: string, v: string) => void jar.set(k, v),
    delete: (k: string) => void jar.delete(k),
  }),
}));

import { sql } from '@/lib/db/client';
import { checkOtp, currentUser, normalisePhone, otpMode, signOut, startOtp, USER_COOKIE } from '../otp';
import { bookingsForPhone } from '@/lib/services/historyService';

const PHONE = '+919876500001';

beforeEach(async () => {
  jar.clear();
  delete process.env.TWILIO_ACCOUNT_SID;
  delete process.env.TWILIO_VERIFY_SID;
  await startOtp('9876500099').catch(() => {}); // makes sure the table exists
  await sql`DELETE FROM otp_codes`;
});
afterAll(() => sql`DELETE FROM otp_codes`);

describe('OTP login', () => {
  it('normalises Indian numbers and rejects junk', () => {
    expect(normalisePhone('98765 00001')).toBe(PHONE);
    expect(normalisePhone('+91 98765-00001')).toBe(PHONE);
    expect(normalisePhone('12345')).toBeNull();
  });

  it('runs in demo mode without Twilio and logs in with the right code', async () => {
    expect(otpMode()).toBe('demo');
    const r = await startOtp('9876500001');
    expect(r.ok && r.demoCode).toMatch(/^\d{6}$/);
    if (!r.ok) return;
    expect((await checkOtp(PHONE, r.demoCode!)).ok).toBe(true);
    expect(await currentUser()).toBe(PHONE);
    await signOut();
    expect(await currentUser()).toBeNull();
  });

  it('stores only a hash of the code', async () => {
    const r = await startOtp('9876500001');
    const [row] = await sql<{ code_hash: string }[]>`SELECT code_hash FROM otp_codes WHERE phone = ${PHONE}`;
    expect(r.ok && row.code_hash).not.toContain(r.ok ? r.demoCode : 'x');
    expect(row.code_hash).toHaveLength(64);
  });

  it('a code works once', async () => {
    const r = await startOtp('9876500001');
    if (!r.ok) throw new Error();
    expect((await checkOtp(PHONE, r.demoCode!)).ok).toBe(true);
    expect((await checkOtp(PHONE, r.demoCode!)).ok).toBe(false);
  });

  it('locks after five wrong tries, even if the sixth is right', async () => {
    const r = await startOtp('9876500001');
    if (!r.ok) throw new Error();
    const wrong = r.demoCode === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) expect((await checkOtp(PHONE, wrong)).ok).toBe(false);
    const last = await checkOtp(PHONE, r.demoCode!);
    expect(last.ok).toBe(false);
    expect(await currentUser()).toBeNull();
  });

  it('refuses expired codes', async () => {
    const r = await startOtp('9876500001');
    if (!r.ok) throw new Error();
    await sql`UPDATE otp_codes SET expires_at = now() - interval '1 second'`;
    expect(await checkOtp(PHONE, r.demoCode!)).toEqual({ ok: false, error: expect.stringMatching(/expired/) });
  });

  it('asks you to wait 30 seconds before resending', async () => {
    expect((await startOtp('9876500001')).ok).toBe(true);
    expect((await startOtp('9876500001')).ok).toBe(false);
  });

  it('rejects a tampered session cookie', async () => {
    const r = await startOtp('9876500001');
    if (!r.ok) throw new Error();
    await checkOtp(PHONE, r.demoCode!);
    const [, exp, sig] = jar.get(USER_COOKIE)!.split('.');
    jar.set(USER_COOKIE, `+919999999999.${exp}.${sig}`);
    expect(await currentUser()).toBeNull();
  });

  it('finds bookings however the phone was typed at checkout', async () => {
    const [b] = await sql<{ customer_phone: string }[]>`SELECT customer_phone FROM bookings LIMIT 1`;
    if (!b) return; // no bookings in this database: nothing to match
    const e164 = normalisePhone(b.customer_phone);
    if (e164) expect((await bookingsForPhone(e164)).length).toBeGreaterThan(0);
  });
});
