// components/listing/PayInPersonToggle.tsx
// On the seller's own Buy Now listing (under $100): let buyers pay cash or
// e-Transfer at the handoff instead of by card. set_listing_pay_in_person
// does the real checks.
'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Banknote } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'

export function PayInPersonToggle({ listingId, enabled }: { listingId: number; enabled: boolean }) {
  const router = useRouter()
  const [on, setOn] = useState(enabled)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function toggle(next: boolean) {
    setError('')
    setBusy(true)
    const { error: rpcError } = await createClient().rpc('set_listing_pay_in_person', { p_listing_id: listingId, p_on: next })
    setBusy(false)
    if (rpcError) return setError(rpcError.code === 'P0001' ? `${rpcError.message}.` : 'Could not save. Please try again.')
    setOn(next)
    router.refresh()
  }

  return (
    <div className="bg-white border rounded-2xl p-4 shadow-sm text-sm space-y-1">
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-1" checked={on} disabled={busy} onChange={(e) => toggle(e.target.checked)} />
        <span>
          <span className="flex items-center gap-1 font-semibold text-slate-800">
            <Banknote className="w-4 h-4 text-[#2E8B57]" /> Buyers can also pay in person
          </span>
          <span className="block text-xs text-slate-500">
            Cash or e-Transfer at the handoff, no Blockparty fee. Blockparty can&apos;t refund or protect either side on those
            sales, so only hand the item over once you have the money.
          </span>
        </span>
      </label>
      {error && <p className="text-xs text-red-700">{error}</p>}
    </div>
  )
}
