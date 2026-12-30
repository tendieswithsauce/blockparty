// components/home/MoneyProtectedButton.tsx
// Floating "Your money is protected" link on the homepage (bottom left; the
// feedback button sits bottom right). Visitors can close it; it stays closed
// on this device.
'use client'

import { useSyncExternalStore, useState } from 'react'
import Link from 'next/link'
import { ShieldCheck, X } from 'lucide-react'

const KEY = 'bp_money_protected_closed'

function subscribe(onChange: () => void) {
  window.addEventListener('storage', onChange)
  return () => window.removeEventListener('storage', onChange)
}

export function MoneyProtectedButton() {
  // Hidden on the server and until we know it wasn't closed before.
  const closedBefore = useSyncExternalStore(
    subscribe,
    () => window.localStorage.getItem(KEY) === '1',
    () => true,
  )
  const [closed, setClosed] = useState(false)
  if (closedBefore || closed) return null

  return (
    <div className="fixed z-40 left-3 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] md:bottom-5 md:left-5 flex items-center rounded-full bg-[#0E4D5C] text-white shadow-lg">
      <Link
        href="/protection"
        className="inline-flex items-center gap-1.5 pl-3 pr-1 py-2 text-sm font-bold hover:text-[#A8D5BA]"
      >
        <ShieldCheck className="w-4 h-4 text-[#A8D5BA]" aria-hidden /> Your money is protected
      </Link>
      <button
        type="button"
        onClick={() => {
          window.localStorage.setItem(KEY, '1')
          setClosed(true)
        }}
        aria-label="Close"
        className="p-2 rounded-full hover:bg-white/10"
      >
        <X className="w-4 h-4" aria-hidden />
      </button>
    </div>
  )
}
