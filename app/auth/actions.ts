'use server'

import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { siteUrl } from '@/lib/site-url'
import { safeNextPath } from '@/lib/auth/redirect'
import { afterSignIn } from '@/lib/auth/onboarding'

export type AuthFormState = {
  error?: string
  message?: string
}

const MIN_PASSWORD_LENGTH = 8

// Turnstile (components/auth/Turnstile.tsx). With the site key set, Supabase
// Auth must have CAPTCHA turned on, and it refuses any sign-up, sign-in or
// reset without a valid token, including ones sent straight to its API.
const CAPTCHA_ON = Boolean(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY)
const CAPTCHA_WAIT = 'Please wait a moment for the security check to finish, then try again.'
const CAPTCHA_FAILED = "The security check didn't go through. Please try again."

function captchaToken(formData: FormData): string | undefined {
  const value = formData.get('captcha_token')
  return typeof value === 'string' && value ? value : undefined
}

function field(formData: FormData, name: string): string {
  const value = formData.get(name)
  return typeof value === 'string' ? value.trim() : ''
}

// ---------------------------------------------------------------------------
// Email + password sign-in
// ---------------------------------------------------------------------------
export async function signIn(_prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const email = field(formData, 'email')
  const password = formData.get('password')
  const next = safeNextPath(formData.get('next'))

  if (!email || typeof password !== 'string' || !password) {
    return { error: 'Enter your email and password.' }
  }

  const token = captchaToken(formData)
  if (CAPTCHA_ON && !token) return { error: CAPTCHA_WAIT }

  const supabase = await createClient()
  const { data, error } = await supabase.auth.signInWithPassword({ email, password, options: { captchaToken: token } })

  if (error) {
    if (error.code === 'captcha_failed') return { error: CAPTCHA_FAILED }
    if (error.code === 'email_not_confirmed') {
      return { error: 'Please confirm your email first. Check your inbox for the link.' }
    }
    return { error: 'Incorrect email or password.' }
  }

  redirect(await afterSignIn(data.user.id, next))
}

// ---------------------------------------------------------------------------
// Email + password sign-up
// ---------------------------------------------------------------------------
export async function signUp(_prev: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const username = field(formData, 'display_name')
  const fullName = field(formData, 'full_name')
  const email = field(formData, 'email')
  const password = formData.get('password')

  if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) {
    return { error: 'Display names are 3–20 letters, numbers or underscores.' }
  }
  if (!fullName) return { error: 'Enter your name.' }
  if (!email) return { error: 'Enter your email.' }
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    return { error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters.` }
  }

  const token = captchaToken(formData)
  if (CAPTCHA_ON && !token) return { error: CAPTCHA_WAIT }

  const supabase = await createClient()
  const { data: nameProblem } = await supabase.rpc('check_username', { p_name: username })
  if (nameProblem) return { error: `Display name: ${nameProblem}` }

  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      // Picked up by the new-user trigger into profiles. If the display name
      // was taken in the meantime, a random one is used instead. Area, phone,
      // address and trusted contact are asked on /welcome after the first
      // sign-in (handle_new_user still accepts the bp_ keys, unused now).
      data: { full_name: fullName, username },
      // The email template builds its link from this ({{ .RedirectTo }}), so a
      // sign-up on the dev site confirms on the dev site. It must be in
      // Supabase's Redirect URLs list, or Supabase falls back to the Site URL.
      emailRedirectTo: `${await siteUrl()}/auth/confirm`,
      captchaToken: token,
    },
  })

  if (error) {
    if (error.code === 'captcha_failed') return { error: CAPTCHA_FAILED }
    if (error.code === 'weak_password') return { error: error.message }
    if (error.code === 'over_email_send_rate_limit') {
      return { error: 'Too many sign-up attempts. Please wait a few minutes and try again.' }
    }
    return { error: 'Could not create your account. Please try again.' }
  }

  // Supabase answers a sign-up for an email that already has an account with a
  // fake success (a user with no identities) and sends no email.
  if (data.user && data.user.identities?.length === 0) {
    return { error: 'An account with this email already exists. Sign in, or reset your password if you forgot it.' }
  }

  // Email confirmation turned off in Supabase: the user is signed in already.
  if (data.session && data.user) redirect(await afterSignIn(data.user.id, '/dashboard', { firstTime: true }))

  return {
    message: `Almost there! We sent a confirmation link to ${email}. Open it to activate your account.`,
  }
}

// ---------------------------------------------------------------------------
// Google OAuth (sign-in and sign-up are the same flow)
// ---------------------------------------------------------------------------
export async function signInWithGoogle(formData: FormData): Promise<void> {
  const next = safeNextPath(formData.get('next'))
  const supabase = await createClient()

  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: `${await siteUrl()}/auth/callback?next=${encodeURIComponent(next)}`,
    },
  })

  if (error || !data.url) {
    redirect(`/login?error=${encodeURIComponent('Google sign-in is unavailable right now.')}`)
  }

  redirect(data.url)
}

// ---------------------------------------------------------------------------
// Forgot password: email a reset link
// ---------------------------------------------------------------------------
export async function requestPasswordReset(
  _prev: AuthFormState,
  formData: FormData
): Promise<AuthFormState> {
  const email = field(formData, 'email')
  if (!email) return { error: 'Enter your email.' }
  const token = captchaToken(formData)
  if (CAPTCHA_ON && !token) return { error: CAPTCHA_WAIT }

  const supabase = await createClient()
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    captchaToken: token,
    // Used by the email template as {{ .RedirectTo }} (see sign-up above).
    redirectTo: `${await siteUrl()}/auth/confirm`,
  })

  if (error?.code === 'captcha_failed') return { error: CAPTCHA_FAILED }
  if (error?.code === 'over_email_send_rate_limit') {
    return { error: 'Too many requests. Please wait a few minutes and try again.' }
  }

  // Same message whether or not the account exists, so emails can't be probed.
  return { message: `If an account exists for ${email}, a reset link is on its way.` }
}

// ---------------------------------------------------------------------------
// Set a new password (user arrives signed in from the reset link)
// ---------------------------------------------------------------------------
export async function updatePassword(
  _prev: AuthFormState,
  formData: FormData
): Promise<AuthFormState> {
  const password = formData.get('password')
  const confirm = formData.get('confirm_password')

  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    return { error: `Password must be at least ${MIN_PASSWORD_LENGTH} characters.` }
  }
  if (password !== confirm) return { error: 'Passwords do not match.' }

  const supabase = await createClient()
  const { data: claims } = await supabase.auth.getClaims()
  if (!claims?.claims?.sub) {
    redirect('/login?error=' + encodeURIComponent('Your reset link expired. Request a new one.'))
  }

  const { error } = await supabase.auth.updateUser({ password })
  if (error) {
    if (error.code === 'same_password') {
      return { error: 'Choose a password different from your current one.' }
    }
    if (error.code === 'weak_password') return { error: error.message }
    return { error: 'Could not update your password. Please try again.' }
  }

  redirect('/dashboard')
}

// ---------------------------------------------------------------------------
// Sign out
// ---------------------------------------------------------------------------
export async function signOut(): Promise<void> {
  const supabase = await createClient()
  await supabase.auth.signOut()
  redirect('/')
}
