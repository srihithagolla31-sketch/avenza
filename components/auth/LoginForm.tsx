'use client';

import { useActionState, useEffect, useRef } from 'react';
import { loginAction, type LoginState } from '@/app/login/actions';
import { prettyPhoneClient } from './phone';

const input = 'mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5 text-lg';
const primary = 'w-full rounded-full bg-teal-700 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-teal-800 disabled:opacity-60';

export default function LoginForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState<LoginState, FormData>(loginAction, { step: 'phone', next });
  const codeRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (state.step === 'code') codeRef.current?.focus();
  }, [state.step, state.phone]);

  if (state.step === 'phone') {
    return (
      <form action={action} className="animate-panel-in mt-6 space-y-4">
        <input type="hidden" name="next" value={state.next ?? next} />
        <label className="block text-sm font-medium">
          Mobile number
          <div className="mt-1 flex items-center gap-2">
            <span className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-2.5 text-lg text-slate-600">+91</span>
            <input name="phone" required inputMode="tel" autoComplete="tel-national" placeholder="98765 43210" className={input.replace('mt-1 ', '')} />
          </div>
        </label>
        {state.error && <p role="alert" className="text-sm text-rose-700">{state.error}</p>}
        <button name="intent" value="send" disabled={pending} className={primary}>
          {pending ? 'Sending…' : 'Send OTP'}
        </button>
      </form>
    );
  }

  return (
    <form action={action} className="animate-panel-in mt-6 space-y-4">
      <input type="hidden" name="next" value={state.next ?? next} />
      <p className="text-sm text-slate-600">
        We sent a 6-digit code to <b className="text-slate-900">{prettyPhoneClient(state.phone ?? '')}</b>.
      </p>
      {state.mode === 'demo' && state.demoCode && (
        <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          Demo mode (no SMS service set up). Your code is <b className="font-mono text-base tracking-widest">{state.demoCode}</b>
        </p>
      )}
      <label className="block text-sm font-medium">
        One-time code
        <input
          ref={codeRef}
          name="code"
          required
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="\d{6}"
          maxLength={6}
          placeholder="••••••"
          className={`${input} text-center font-mono tracking-[0.5em]`}
        />
      </label>
      {state.error && <p role="alert" className="text-sm text-rose-700">{state.error}</p>}
      <button name="intent" value="verify" disabled={pending} className={primary}>
        {pending ? 'Checking…' : 'Verify and log in'}
      </button>
      <div className="flex justify-between text-sm">
        <button name="intent" value="change" formNoValidate className="text-slate-700 underline-offset-4 hover:underline">Change number</button>
        <button name="intent" value="resend" formNoValidate className="text-teal-700 underline-offset-4 hover:underline">Resend code</button>
      </div>
    </form>
  );
}
