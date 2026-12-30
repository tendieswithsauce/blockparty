// components/auth/Turnstile.tsx
// Cloudflare Turnstile, the CAPTCHA on sign-up, sign-in and password reset.
// It puts its token in a hidden "captcha_token" field; the server action hands
// it to Supabase Auth, which checks it with Cloudflare (Supabase: Auth →
// Attack Protection → CAPTCHA, provider Turnstile, with the secret key).
// Without NEXT_PUBLIC_TURNSTILE_SITE_KEY it renders nothing and forms work as
// before, so turn CAPTCHA on in Supabase only after the key is set here.
// Most people never see it: it only asks for a click when Cloudflare is unsure.
// The check takes a second or two after the page opens. If the form is sent
// before it finishes, the submission waits and goes through on its own once
// the token arrives, instead of failing with "wait for the check".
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
  const [waiting, setWaiting] = useState(false)
  // Read inside DOM listeners and Turnstile callbacks, which don't see state.
  const tokenRef = useRef('')
  const loadFailedRef = useRef(false)
  const input = useRef<HTMLInputElement>(null)
  // The button that sent the form while the check was still running.
  const heldSubmit = useRef<{ form: HTMLFormElement; submitter: HTMLElement | null } | null>(null)

  function gotToken(t: string) {
    tokenRef.current = t
    if (input.current) input.current.value = t
    setToken(t)
    const held = heldSubmit.current
    if (t && held) {
      heldSubmit.current = null
      setWaiting(false)
      held.form.requestSubmit(held.submitter)
    }
  }

  function lostToken() {
    tokenRef.current = ''
    setToken('')
  }

  // Hold a submission made before the check finished (capture listener on the
  // form, so React's form action never sees it), then send it with the token.
  useEffect(() => {
    if (!SITE_KEY) return
    const form = box.current?.closest('form')
    if (!form) return
    const onSubmit = (e: SubmitEvent) => {
      if (tokenRef.current || loadFailedRef.current) return
      e.preventDefault()
      e.stopPropagation()
      heldSubmit.current = { form, submitter: e.submitter }
      setWaiting(true)
    }
    form.addEventListener('submit', onSubmit, true)
    return () => form.removeEventListener('submit', onSubmit, true)
  }, [])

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
          callback: (t: string) => gotToken(t),
          'expired-callback': () => lostToken(),
          'timeout-callback': () => lostToken(),
          'error-callback': () => {
            lostToken()
            // Let a held submission through: the server explains what went wrong.
            const held = heldSubmit.current
            if (held) {
              heldSubmit.current = null
              setWaiting(false)
              loadFailedRef.current = true
              held.form.requestSubmit(held.submitter)
              loadFailedRef.current = false
            }
          },
        })
      })
      .catch(() => {
        if (cancelled) return
        loadFailedRef.current = true
        setLoadFailed(true)
        setWaiting(false)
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
      tokenRef.current = ''
      window.turnstile.reset(widget.current)
      // Cleared in a microtask, not during render, so React doesn't re-render twice.
      queueMicrotask(() => setToken(''))
    }
  }, [resetSignal])

  if (!SITE_KEY) return null
  return (
    <div>
      <input ref={input} type="hidden" name="captcha_token" value={token} />
      <div ref={box} />
      {waiting && (
        <p className="text-xs text-gray-600" role="status">
          Finishing a quick security check&hellip; this will carry on by itself.
        </p>
      )}
      {loadFailed && (
        <p className="text-xs text-red-700">
          The security check couldn&apos;t load. Turn off any content blocker for this site and reload the page.
        </p>
      )}
    </div>
  )
}
