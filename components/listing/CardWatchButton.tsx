// components/listing/CardWatchButton.tsx
// Heart on a listing card (Browse, the homepage). The signed-in member's
// watchlist is loaded once per page and shared by every card, so a grid of
// 24 cards makes one query, not 24. Signed out, the heart goes to sign-in.
'use client'

import { useEffect, useState, useSyncExternalStore } from 'react'
import { useRouter } from 'next/navigation'
import { Heart } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'

type Store = { status: 'loading' | 'ready'; userId: string | null; ids: Set<number> }

let store: Store = { status: 'loading', userId: null, ids: new Set() }
let started = false
const listeners = new Set<() => void>()

function set(next: Store) {
  store = next
  listeners.forEach((l) => l())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

const SERVER_STORE: Store = { status: 'loading', userId: null, ids: new Set() }

async function load() {
  const supabase = createClient()
  const { data } = await supabase.auth.getUser()
  const userId = data.user?.id ?? null
  if (!userId) return set({ status: 'ready', userId: null, ids: new Set() })
  const { data: rows } = await supabase.from('watchlist').select('listing_id')
  set({ status: 'ready', userId, ids: new Set((rows ?? []).map((r) => r.listing_id)) })
}

export function CardWatchButton({ listingId, sellerId, title }: { listingId: number; sellerId: string; title: string }) {
  const s = useSyncExternalStore(subscribe, () => store, () => SERVER_STORE)
  const router = useRouter()
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!started) {
      started = true
      load().catch(() => set({ status: 'ready', userId: null, ids: new Set() }))
    }
  }, [])

  // Your own listing: nothing to watch.
  if (s.status === 'loading' || s.userId === sellerId) return null
  const watching = s.ids.has(listingId)

  const onClick = async (e: React.MouseEvent) => {
    // The card around this is a link: don't open the listing.
    e.preventDefault()
    e.stopPropagation()
    if (!s.userId) return router.push(`/login?next=${encodeURIComponent(location.pathname + location.search)}`)
    if (busy) return
    setBusy(true)
    const supabase = createClient()
    const { error } = watching
      ? await supabase.from('watchlist').delete().eq('listing_id', listingId)
      : await supabase.from('watchlist').insert({ listing_id: listingId })
    setBusy(false)
    if (error && error.code !== '23505') return
    const ids = new Set(store.ids)
    if (watching) ids.delete(listingId)
    else ids.add(listingId)
    set({ ...store, ids })
  }

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      aria-pressed={watching}
      aria-label={watching ? `Stop watching ${title}` : `Watch ${title}`}
      title={watching ? 'Watching' : 'Watch'}
      className="absolute top-2 left-2 sm:top-3 sm:left-3 w-9 h-9 rounded-full bg-white/95 shadow-sm flex items-center justify-center text-[#F26B5B] hover:scale-105 transition disabled:opacity-60"
    >
      <Heart className={`w-5 h-5 ${watching ? 'fill-current' : ''}`} />
    </button>
  )
}
