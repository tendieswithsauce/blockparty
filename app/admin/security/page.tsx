// app/admin/security/page.tsx
// Two-factor sign-in for admins (audit H1). The database only treats a member
// as an admin in a session that passed a second factor (is_admin() checks for
// aal2), so an admin signs in with their password, then enters a code from an
// authenticator app here. The first time, they scan a QR code to set it up.
'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { KeyRound, ShieldCheck } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { SiteHeader } from '@/components/SiteHeader'

const card = 'bg-white border rounded-2xl p-6 shadow-sm'

type Step =
  | { kind: 'loading' }
  | { kind: 'not_admin' }
  | { kind: 'done' }
  | { kind: 'challenge'; factorId: string }
  | { kind: 'enroll'; factorId: string; qrCode: string; secret: string }
  | { kind: 'error'; message: string }

export default function AdminSecurityPage() {
  const router = useRouter()
  const [step, setStep] = useState<Step>({ kind: 'loading' })
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    const supabase = createClient()
    const { data: access } = await supabase.rpc('admin_access')
    if (access === 'ok') return setStep({ kind: 'done' })
    if (access !== 'needs_mfa') return setStep({ kind: 'not_admin' })

    const { data: factors, error: listError } = await supabase.auth.mfa.listFactors()
    if (listError) return setStep({ kind: 'error', message: 'Could not load your sign-in settings. Reload the page.' })
    const verified = factors.totp.find((f) => f.status === 'verified')
    if (verified) return setStep({ kind: 'challenge', factorId: verified.id })

    // A set-up that was started but never finished blocks a new one: clear it.
    for (const f of factors.all.filter((x) => x.status === 'unverified')) {
      await supabase.auth.mfa.unenroll({ factorId: f.id })
    }
    const { data: enrolled, error: enrollError } = await supabase.auth.mfa.enroll({
      factorType: 'totp',
      friendlyName: 'Blockparty admin',
    })
    if (enrollError || !enrolled) {
      return setStep({ kind: 'error', message: 'Could not start two-factor set-up. Reload the page to try again.' })
    }
    setStep({ kind: 'enroll', factorId: enrolled.id, qrCode: enrolled.totp.qr_code, secret: enrolled.totp.secret })
  }, [])

  useEffect(() => {
    const first = setTimeout(load, 0)
    return () => clearTimeout(first)
  }, [load])

  async function verify(factorId: string) {
    setError('')
    const clean = code.replace(/\s/g, '')
    if (!/^\d{6}$/.test(clean)) return setError('Enter the 6-digit code from your authenticator app.')
    setBusy(true)
    const { error: verifyError } = await createClient().auth.mfa.challengeAndVerify({ factorId, code: clean })
    setBusy(false)
    if (verifyError) return setError("That code didn't work. Codes change every 30 seconds; try the current one.")
    router.replace('/admin')
    router.refresh()
  }

  const codeForm = (factorId: string, label: string) => (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault()
        verify(factorId)
      }}
    >
      <label htmlFor="mfa-code" className="block text-sm font-semibold text-slate-700">
        {label}
      </label>
      <input
        id="mfa-code"
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={7}
        value={code}
        onChange={(e) => setCode(e.target.value)}
        className="w-40 rounded-xl border px-3 py-2 text-lg tracking-widest tabular-nums"
        autoFocus
      />
      {error && <p className="text-sm text-red-700">{error}</p>}
      <button
        type="submit"
        disabled={busy}
        className="block px-5 py-2.5 rounded-full bg-[#0E4D5C] text-white font-bold hover:bg-[#0b3f4b] disabled:opacity-60"
      >
        {busy ? 'Checking…' : 'Verify'}
      </button>
    </form>
  )

  return (
    <div className="min-h-screen bg-[#FAF8F5] text-[#1E293B]">
      <SiteHeader />
      <main className="max-w-xl mx-auto px-4 py-8 space-y-6">
        <h1 className="text-3xl font-extrabold text-[#0E4D5C]">Admin sign-in</h1>
        {step.kind === 'loading' ? (
          <div className="h-48 rounded-2xl bg-slate-200 animate-pulse" />
        ) : step.kind === 'not_admin' ? (
          <div className={card}>
            <p className="font-semibold">Page not found</p>
            <Link href="/" className="text-sm text-[#0E4D5C] underline">
              Go home
            </Link>
          </div>
        ) : step.kind === 'error' ? (
          <div className={`${card} text-sm text-red-700`}>{step.message}</div>
        ) : step.kind === 'done' ? (
          <div className={`${card} flex items-start gap-3`}>
            <ShieldCheck className="w-6 h-6 text-green-700 shrink-0" />
            <div className="space-y-2">
              <p className="font-semibold">Two-factor sign-in is on for this session.</p>
              <Link href="/admin" className="text-sm font-semibold text-[#0E4D5C] underline">
                Go to the admin page
              </Link>
            </div>
          </div>
        ) : step.kind === 'challenge' ? (
          <div className={`${card} space-y-4`}>
            <p className="flex items-center gap-2 text-sm text-slate-600">
              <KeyRound className="w-5 h-5 text-[#0E4D5C]" /> Admin pages need a code from your authenticator app each
              time you sign in.
            </p>
            {codeForm(step.factorId, 'Code from your authenticator app')}
          </div>
        ) : (
          <div className={`${card} space-y-4`}>
            <p className="text-sm text-slate-600">
              Admin pages now need two-factor sign-in. Scan this code with an authenticator app (Google Authenticator,
              1Password, Authy or similar), then enter the 6-digit code it shows.
            </p>
            {/* Supabase returns the QR code as an SVG data URL. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={step.qrCode} alt="QR code for your authenticator app" className="w-48 h-48 border rounded-xl p-2 bg-white" />
            <p className="text-xs text-slate-500">
              Can&apos;t scan? Enter this key instead: <code className="break-all select-all">{step.secret}</code>
            </p>
            {codeForm(step.factorId, 'Code from the app')}
            <p className="text-xs text-slate-500">
              Keep the app on your phone. If you lose it, another admin (or the Supabase dashboard) has to remove the
              factor before you can set it up again.
            </p>
          </div>
        )}
      </main>
    </div>
  )
}
