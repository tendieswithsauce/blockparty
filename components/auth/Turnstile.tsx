// components/auth/Turnstile.tsx
// Cloudflare Turnstile, the CAPTCHA on sign-up, sign-in and password reset.
// It puts its token in a hidden "captcha_token" field; the server action hands
// it to Supabase Auth, which checks it with Cloudflare (Supabase: Auth →
// Attack Protection → CAPTCHA, provider Turnstile, with the secret key).
// Without NEXT_PUBLIC_TURNSTILE_SITE_KEY it renders nothing and forms work as
// before, so turn CAPTCHA on in Supabase only after the key is set here.
// Most people never see it: it only asks for a click when Cloudflare is unsure.
'use client'

import { useEffect, useRef, useState } from 'react'

type TurnstileApi = {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string
  reset: (id: string) => void
  remove: (id: string) => void
}

declare global {
  interface Window {
    turnstile?: TurnstileApi
  }
}

const SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY
const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'

let loading: Promise<void> | null = null
function loadScript(): Promise<void> {
  if (window.turnstile) return Promise.resolve()
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      const s = document.createElement('script')
      s.src = SCRIPT_URL
      s.async = true
      s.onload = () => resolve()
      s.onerror = () => {
        loading = null
        reject(new Error('Turnstile failed to load'))
      }
      document.head.appendChild(s)
    })
  }
  return loading
}

/**
 * Place inside the form. `resetSignal` should change after every submission
 * (pass the action state): a token works once, so a fresh one is fetched.
 */
export function Turnstile({ action, resetSignal }: { action: string; resetSignal?: unknown }) {
  const box = useRef<HTMLDivElement>(null)
  const widget = useRef<string | null>(null)
  const [token, setToken] = useState('')
  const [loadFailed, setLoadFailed] = useState(false)

  useEffect(() => {
    if (!SITE_KEY) return
    let cancelled = false
    loadScript()
      .then(() => {
        if (cancelled || !box.current || !window.turnstile || widget.current) return
        widget.current = window.turnstile.render(box.current, {
          sitekey: SITE_KEY,
          action,
          appearance: 'interaction-only',
          size: 'flexible',
          theme: 'light',
          callback: (t: string) => setToken(t),
          'expired-callback': () => setToken(''),
          'error-callback': () => setToken(''),
        })
      })
      .catch(() => {
        if (!cancelled) setLoadFailed(true)
      })
    return () => {
      cancelled = true
      if (widget.current && window.turnstile) window.turnstile.remove(widget.current)
      widget.current = null
    }
  }, [action])

  // After each submission the used token is spent: get a new one.
  const first = useRef(true)
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    if (widget.current && window.turnstile) {
      window.turnstile.reset(widget.current)
      // Cleared in a microtask, not during render, so React doesn't re-render twice.
      queueMicrotask(() => setToken(''))
    }
  }, [resetSignal])

  if (!SITE_KEY) return null
  return (
    <div>
      <input type="hidden" name="captcha_token" value={token} />
      <div ref={box} />
      {loadFailed && (
        <p className="text-xs text-red-700">
          The security check couldn&apos;t load. Turn off any content blocker for this site and reload the page.
        </p>
      )}
    </div>
  )
}
