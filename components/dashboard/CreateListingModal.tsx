// components/dashboard/CreateListingModal.tsx
// "New listing" form with photo upload. Photos go to the public
// listing-photos bucket under <user id>/..., then the listing row stores their paths.
'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Camera, Home, ImagePlus, Loader2, MapPin, Truck, X } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { PAY_IN_PERSON_MAX_CENTS, payInPersonAllowed } from '@/lib/purchase-rules'
import { AreaSelect } from '@/components/AreaSelect'
import { CategorySelect } from '@/components/CategorySelect'
import { CONDITIONS } from '@/lib/categories'
import type { ListingCondition } from '@/lib/supabase/database.types'
import { MAX_PRICE_CENTS, dollarsToCents, formatCents } from '@/lib/money'
import { MIN_PRICE_CENTS, PLATFORM_FEE_LABEL, sellerPayoutCents } from '@/lib/fees'
import { checkMyNewListing } from '@/app/listings/actions'
import { prepareListingPhoto } from '@/lib/listing-photo'
import type { ModerationResult } from '@/lib/moderation/check-listing'

const AUCTION_DURATIONS_DAYS = [1, 3, 5, 7] as const
const DELIVERY_KM = [5, 10, 15, 25, 50] as const
const MAX_PHOTOS = 8
// Every photo is shrunk and re-saved as a JPEG in the browser before upload
// (lib/listing-photo.ts), which also strips its location data. This is just a
// last check against the bucket's 5 MB limit.
const MAX_PHOTO_BYTES = 5 * 1024 * 1024

type Photo = { file: File; preview: string }

export function CreateListingModal({
  defaultArea,
  freeOnly = false,
  onClose,
  onCreated,
}: {
  defaultArea?: string
  /** The seller hasn't set up payouts: they can only give things away (no money involved). */
  freeOnly?: boolean
  onClose: () => void
  /** 'approved' = live now; 'held' = waiting for a person to review it. */
  onCreated: (result: ModerationResult) => void
}) {
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [price, setPrice] = useState('')
  const [listingType, setListingType] = useState<'fixed' | 'auction' | 'free'>(freeOnly ? 'free' : 'fixed')
  const [durationDays, setDurationDays] = useState<number>(3)
  const [useReserve, setUseReserve] = useState(false)
  const [reserve, setReserve] = useState('')
  // Set Price: firm, or open to offers (optionally declining offers below an amount).
  const [acceptsOffers, setAcceptsOffers] = useState(false)
  const [offerFloor, setOfferFloor] = useState('')
  const [payInPerson, setPayInPerson] = useState(false)
  const [areaId, setAreaId] = useState<string>(defaultArea ?? '')
  const [categoryId, setCategoryId] = useState('')
  const [condition, setCondition] = useState<ListingCondition | ''>('')
  const [photos, setPhotos] = useState<Photo[]>([])
  const [offersMeetup, setOffersMeetup] = useState(true)
  const [offersPickup, setOffersPickup] = useState(false)
  const [offersDelivery, setOffersDelivery] = useState(false)
  const [deliveryFee, setDeliveryFee] = useState('')
  const [deliveryKm, setDeliveryKm] = useState<number>(10)
  const [hasHomeAddress, setHasHomeAddress] = useState<boolean | null>(null)
  const [error, setError] = useState('')
  const [status, setStatus] = useState('')
  const [saving, setSaving] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const cameraInput = useRef<HTMLInputElement>(null)
  const [preparing, setPreparing] = useState(false)
  const photosRef = useRef<Photo[]>([])
  useEffect(() => {
    photosRef.current = photos
  }, [photos])

  // Pickup at home needs the seller's address on their profile.
  useEffect(() => {
    let cancelled = false
    const supabase = createClient()
    supabase.auth.getUser().then(async ({ data }) => {
      if (!data.user) return
      const { data: p } = await supabase.from('profiles').select('home_address').eq('id', data.user.id).maybeSingle()
      if (!cancelled) setHasHomeAddress(Boolean(p?.home_address))
    })
    return () => {
      cancelled = true
    }
  }, [])

  // Free the preview object URLs when the modal closes.
  useEffect(() => () => photosRef.current.forEach((p) => URL.revokeObjectURL(p.preview)), [])

  async function addFiles(input: HTMLInputElement) {
    const files = input.files ? Array.from(input.files) : []
    // Clear now so picking the same photo again still fires a change.
    input.value = ''
    if (files.length === 0) return
    setError('')
    const room = MAX_PHOTOS - photosRef.current.length
    if (files.length > room) setError(`You can add up to ${MAX_PHOTOS} photos.`)
    setPreparing(true)
    const next: Photo[] = []
    for (const original of files.slice(0, Math.max(room, 0))) {
      try {
        const file = await prepareListingPhoto(original)
        if (file.size > MAX_PHOTO_BYTES) throw new Error('too big')
        next.push({ file, preview: URL.createObjectURL(file) })
      } catch {
        setError(`We couldn't use ${original.name || 'that photo'}. Try a JPG or PNG photo.`)
      }
    }
    setPreparing(false)
    setPhotos((current) => {
      const space = MAX_PHOTOS - current.length
      next.slice(space).forEach((p) => URL.revokeObjectURL(p.preview))
      return [...current, ...next.slice(0, space)]
    })
  }

  function removePhoto(index: number) {
    setPhotos((current) => {
      URL.revokeObjectURL(current[index].preview)
      return current.filter((_, i) => i !== index)
    })
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError('')

    const free = listingType === 'free'
    const priceCents = free ? 0 : dollarsToCents(price)
    if (priceCents === null) {
      setError('Enter a valid price greater than $0.')
      return
    }
    if (!free && priceCents < MIN_PRICE_CENTS) {
      setError(`The lowest price on Blockparty is ${formatCents(MIN_PRICE_CENTS)}.`)
      return
    }
    if (priceCents > MAX_PRICE_CENTS) {
      setError(`Blockparty is for items up to ${formatCents(MAX_PRICE_CENTS)}. Lower the price to list it.`)
      return
    }
    let reserveCents: number | null = null
    if (listingType === 'auction' && useReserve) {
      reserveCents = dollarsToCents(reserve)
      if (reserveCents === null) {
        setError('Enter a valid reserve price, or choose No reserve.')
        return
      }
      if (reserveCents <= priceCents) {
        setError('The reserve must be higher than the starting price.')
        return
      }
      if (reserveCents > MAX_PRICE_CENTS) {
        setError(`The reserve can be at most ${formatCents(MAX_PRICE_CENTS)}.`)
        return
      }
    }
    let offerFloorCents: number | null = null
    if (listingType === 'fixed' && acceptsOffers && offerFloor.trim()) {
      offerFloorCents = dollarsToCents(offerFloor)
      if (offerFloorCents === null) {
        setError('Enter a valid amount to decline offers below, or leave it empty.')
        return
      }
      if (offerFloorCents >= priceCents) {
        setError('The amount to decline offers below must be less than your price.')
        return
      }
    }
    if (!categoryId) {
      setError('Choose a category so buyers can find your item.')
      return
    }
    if (!condition) {
      setError("Choose the item's condition.")
      return
    }
    if (photos.length === 0) {
      setError('Add at least one photo so buyers can see the item.')
      return
    }
    if (!areaId) {
      setError('Choose your area so buyers know roughly where the item is.')
      return
    }
    if (!offersMeetup && !offersPickup && (free || !offersDelivery)) {
      setError('Choose at least one way for the buyer to get the item.')
      return
    }
    let deliveryFeeCents: number | null = null
    if (offersDelivery && !free) {
      deliveryFeeCents = deliveryFee.trim() === '' || Number(deliveryFee) === 0 ? 0 : dollarsToCents(deliveryFee)
      if (deliveryFeeCents === null || deliveryFeeCents > 10000) {
        setError('Set a delivery fee between $0 and $100.')
        return
      }
    }

    setSaving(true)
    const supabase = createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      setError('Your session expired. Please sign in again.')
      setSaving(false)
      return
    }

    // 1. Upload photos into the seller's folder.
    const uploaded: string[] = []
    for (const [i, photo] of photos.entries()) {
      setStatus(`Uploading photo ${i + 1} of ${photos.length}…`)
      const path = `${user.id}/${crypto.randomUUID()}.jpg`
      const { error: uploadError } = await supabase.storage
        .from('listing-photos')
        .upload(path, photo.file, { contentType: photo.file.type, cacheControl: '31536000' })
      if (uploadError) {
        if (uploaded.length) await supabase.storage.from('listing-photos').remove(uploaded)
        setError(`Could not upload ${photo.file.name}: ${uploadError.message}`)
        setStatus('')
        setSaving(false)
        return
      }
      uploaded.push(path)
    }

    // 2. Create the listing (and its secret reserve) in one call.
    setStatus('Publishing…')
    const { data: newId, error: insertError } = await supabase.rpc('create_listing', {
      p_title: title.trim(),
      p_description: description.trim() || null,
      p_listing_type: listingType,
      p_area_id: areaId,
      p_category_id: categoryId,
      p_condition: condition,
      p_image_paths: uploaded,
      p_price_cents: priceCents,
      p_duration_days: listingType === 'auction' ? durationDays : null,
      p_reserve_cents: reserveCents,
      p_offers_meetup: offersMeetup,
      p_offers_pickup: offersPickup,
      p_delivery_fee_cents: deliveryFeeCents,
      p_delivery_km: offersDelivery && !free ? deliveryKm : null,
      p_accepts_offers: listingType === 'fixed' && acceptsOffers,
      p_offer_floor_cents: offerFloorCents,
    })

    if (insertError) {
      await supabase.storage.from('listing-photos').remove(uploaded)
      setError(
        insertError.code === '42501'
          ? 'Finish setting up payouts before listing an item.'
          : insertError.code === 'P0001'
            ? insertError.message
            : `Could not publish your listing: ${insertError.message}`,
      )
      setStatus('')
      setSaving(false)
      return
    }

    // Pay in person is set separately (create_listing doesn't take it).
    if (listingType === 'fixed' && payInPerson && payInPersonAllowed(priceCents)) {
      const { error: pipError } = await supabase.rpc('set_listing_pay_in_person', { p_listing_id: newId, p_on: true })
      if (pipError) console.error('set_listing_pay_in_person failed', pipError.message)
    }

    // 3. The automatic check (a few seconds). If it fails, it runs again
    //    in the background and the listing goes live once it passes.
    setStatus('Checking your listing…')
    const result = await checkMyNewListing(newId).catch((): ModerationResult => 'error')
    setSaving(false)
    onCreated(result)
  }

  const inputClass =
    'mt-1 w-full border border-slate-300 px-3 py-2 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0E4D5C]'

  return (
    <div className="fixed inset-0 bg-black/50 flex items-end sm:items-center justify-center sm:p-4 z-50" role="dialog" aria-modal="true">
      <div className="bg-white max-w-lg w-full rounded-t-2xl sm:rounded-2xl max-h-[92dvh] overflow-y-auto pb-[env(safe-area-inset-bottom)]">
        <div className="flex items-center justify-between px-4 sm:px-6 pt-5 sm:pt-6">
          <h2 className="text-xl font-bold text-[#0E4D5C]">New listing</h2>
          <button type="button" onClick={onClose} disabled={saving} className="p-1 rounded-full hover:bg-slate-100" aria-label="Close">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-4 sm:p-6">
          {error && <div className="p-3 text-sm rounded-lg bg-red-50 text-red-700">{error}</div>}

          {/* Photos */}
          <div>
            <span className="block text-sm font-medium text-gray-700">
              Photos <span className="text-gray-400 font-normal">({photos.length}/{MAX_PHOTOS}, first one is the cover)</span>
            </span>
            <div className="mt-2 grid grid-cols-4 gap-2">
              {photos.map((photo, i) => (
                <div key={photo.preview} className="relative aspect-square rounded-lg overflow-hidden border">
                  {/* eslint-disable-next-line @next/next/no-img-element -- local blob preview */}
                  <img src={photo.preview} alt={`Photo ${i + 1}`} className="w-full h-full object-cover" />
                  {i === 0 && (
                    <span className="absolute bottom-1 left-1 text-[10px] font-bold uppercase bg-[#0E4D5C] text-white px-1.5 py-0.5 rounded">
                      Cover
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => removePhoto(i)}
                    disabled={saving}
                    className="absolute top-1 right-1 bg-black/60 text-white rounded-full p-0.5 hover:bg-black/80"
                    aria-label={`Remove photo ${i + 1}`}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
              {preparing && (
                <div className="aspect-square rounded-lg border bg-slate-50 flex flex-col items-center justify-center gap-1 text-slate-500">
                  <Loader2 className="w-6 h-6 animate-spin" />
                  <span className="text-xs font-medium">Adding…</span>
                </div>
              )}
              {photos.length < MAX_PHOTOS && !preparing && (
                <>
                  <button
                    type="button"
                    onClick={() => cameraInput.current?.click()}
                    disabled={saving}
                    className="aspect-square rounded-lg border-2 border-dashed border-slate-300 flex flex-col items-center justify-center gap-1 text-slate-500 hover:border-[#0E4D5C] hover:text-[#0E4D5C] transition"
                  >
                    <Camera className="w-6 h-6" />
                    <span className="text-xs font-medium">Take photo</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInput.current?.click()}
                    disabled={saving}
                    className="aspect-square rounded-lg border-2 border-dashed border-slate-300 flex flex-col items-center justify-center gap-1 text-slate-500 hover:border-[#0E4D5C] hover:text-[#0E4D5C] transition"
                  >
                    <ImagePlus className="w-6 h-6" />
                    <span className="text-xs font-medium">Choose photos</span>
                  </button>
                </>
              )}
            </div>
            {/* Phones open the camera for this one; computers fall back to a file picker. */}
            <input
              ref={cameraInput}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => addFiles(e.currentTarget)}
            />
            <input
              ref={fileInput}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => addFiles(e.currentTarget)}
            />
            <p className="mt-1 text-xs text-gray-500">
              Up to {MAX_PHOTOS} photos. We resize them and remove location data before they&apos;re posted.
            </p>
          </div>

          <div>
            <label htmlFor="listing-title" className="block text-sm font-medium text-gray-700">Title</label>
            <input
              id="listing-title"
              type="text"
              required
              maxLength={120}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className={inputClass}
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label htmlFor="listing-category" className="block text-sm font-medium text-gray-700">Category</label>
              <CategorySelect id="listing-category" mode="pick" value={categoryId} onChange={setCategoryId} className={inputClass} required />
            </div>
            <div>
              <label htmlFor="listing-condition" className="block text-sm font-medium text-gray-700">Condition</label>
              <select
                id="listing-condition"
                value={condition}
                onChange={(e) => setCondition(e.target.value as ListingCondition)}
                className={inputClass}
                required
              >
                <option value="" disabled>
                  Choose
                </option>
                {CONDITIONS.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
              {condition && <p className="mt-1 text-xs text-gray-500">{CONDITIONS.find((c) => c.value === condition)?.hint}</p>}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            {listingType === 'free' ? (
              <div className="text-sm text-slate-600 self-end">
                <p className="text-2xl font-extrabold text-[#2E8B57]">Free</p>
                <p className="text-xs text-gray-500">No fees. The first person to claim it gets it.</p>
              </div>
            ) : (
            <div>
              <label htmlFor="listing-price" className="block text-sm font-medium text-gray-700">
                {listingType === 'auction' ? 'Starting price ($)' : 'Price ($)'}
              </label>
              <input
                id="listing-price"
                type="number"
                step="0.01"
                min={MIN_PRICE_CENTS / 100}
                max={MAX_PRICE_CENTS / 100}
                required
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                className={inputClass}
              />
              <p className="mt-1 text-xs text-gray-500">{formatCents(MIN_PRICE_CENTS)} to {formatCents(MAX_PRICE_CENTS)}{listingType === 'auction' ? ', including bids' : ''}.</p>
              <p className="mt-1 text-xs text-gray-500">
                {(() => {
                  const cents = price ? dollarsToCents(price) : null
                  return cents && cents >= MIN_PRICE_CENTS && cents <= MAX_PRICE_CENTS
                    ? `You get ${formatCents(sellerPayoutCents(cents))}${listingType === 'auction' ? ' at this price' : ''} after the ${PLATFORM_FEE_LABEL} Blockparty fee.`
                    : `The Blockparty fee is ${PLATFORM_FEE_LABEL} of the sale price.`
                })()}
              </p>
            </div>
            )}
            <div>
              <label htmlFor="listing-format" className="block text-sm font-medium text-gray-700">Format</label>
              <select
                id="listing-format"
                value={listingType}
                onChange={(e) => setListingType(e.target.value as 'fixed' | 'auction' | 'free')}
                className={inputClass}
              >
                <option value="fixed" disabled={freeOnly}>
                  Buy Now (set your price)
                </option>
                <option value="auction" disabled={freeOnly}>
                  Auction
                </option>
                <option value="free">Free (give it away)</option>
              </select>
            </div>
          </div>
          {freeOnly && (
            <p className="-mt-2 text-xs text-gray-500">
              To sell for money, set up payouts from your dashboard first. Giving things away doesn&apos;t need it.
            </p>
          )}

          {listingType === 'fixed' && (
            <fieldset>
              <legend className="block text-sm font-medium text-gray-700">Offers</legend>
              <div className="mt-1 flex gap-4 text-sm">
                <label className="inline-flex items-center gap-2">
                  <input type="radio" name="offers" checked={!acceptsOffers} onChange={() => setAcceptsOffers(false)} />
                  Firm price
                </label>
                <label className="inline-flex items-center gap-2">
                  <input type="radio" name="offers" checked={acceptsOffers} onChange={() => setAcceptsOffers(true)} />
                  Open to offers
                </label>
              </div>
              {acceptsOffers && (
                <input
                  id="listing-offer-floor"
                  type="number"
                  step="0.01"
                  min={MIN_PRICE_CENTS / 100}
                  placeholder="Decline offers below ($), optional"
                  aria-label="Automatically decline offers below this amount, in dollars"
                  value={offerFloor}
                  onChange={(e) => setOfferFloor(e.target.value)}
                  className={inputClass}
                />
              )}
              <p className="mt-1 text-xs text-gray-500">
                {acceptsOffers
                  ? "Buyers can offer less, with their card already on hold. You accept, meet them in the middle, or decline. Offers below the amount you set (never shown to buyers) are declined for you; leave it empty to answer every offer yourself."
                  : 'Buyers pay your price or nothing. You can open it to offers later from the listing page.'}
              </p>
            </fieldset>
          )}

          {listingType === 'fixed' && (() => {
            const cents = price ? dollarsToCents(price) : null
            if (!payInPersonAllowed(cents)) return null
            return (
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-1" checked={payInPerson} onChange={(e) => setPayInPerson(e.target.checked)} />
                <span>
                  <span className="font-medium text-gray-700">Buyers can also pay in person</span>
                  <span className="block text-xs text-gray-500">
                    For items under {formatCents(PAY_IN_PERSON_MAX_CENTS)}: the buyer can pay you cash or e-Transfer at the
                    handoff instead of by card. No Blockparty fee on those sales, but no buyer or seller protection
                    either. Only hand the item over once you have the money.
                  </span>
                </span>
              </label>
            )
          })()}

          {listingType === 'auction' && (
            <div>
              <label htmlFor="listing-duration" className="block text-sm font-medium text-gray-700">Auction length</label>
              <select
                id="listing-duration"
                value={durationDays}
                onChange={(e) => setDurationDays(Number(e.target.value))}
                className={inputClass}
              >
                {AUCTION_DURATIONS_DAYS.map((d) => (
                  <option key={d} value={d}>
                    {d} {d === 1 ? 'day' : 'days'}
                  </option>
                ))}
              </select>
            </div>
          )}

          {listingType === 'auction' && (
            <fieldset>
              <legend className="block text-sm font-medium text-gray-700">Reserve price</legend>
              <div className="mt-1 flex gap-4 text-sm">
                <label className="inline-flex items-center gap-2">
                  <input type="radio" name="reserve" checked={!useReserve} onChange={() => setUseReserve(false)} />
                  No reserve
                </label>
                <label className="inline-flex items-center gap-2">
                  <input type="radio" name="reserve" checked={useReserve} onChange={() => setUseReserve(true)} />
                  Set a reserve
                </label>
              </div>
              {useReserve && (
                <input
                  id="listing-reserve"
                  type="number"
                  step="0.01"
                  min={MIN_PRICE_CENTS / 100}
                  max={MAX_PRICE_CENTS / 100}
                  required
                  placeholder="Lowest price you'll accept ($)"
                  aria-label="Reserve price in dollars"
                  value={reserve}
                  onChange={(e) => setReserve(e.target.value)}
                  className={inputClass}
                />
              )}
              <p className="mt-1 text-xs text-gray-500">
                {useReserve
                  ? "Kept secret. Bidders only see whether it's been met. If bidding ends below it, the item doesn't sell."
                  : 'The item sells to the highest bidder, whatever the final price.'}
              </p>
            </fieldset>
          )}

          <div>
            <label htmlFor="listing-area" className="block text-sm font-medium text-gray-700">Your area</label>
            <AreaSelect
              id="listing-area"
              value={areaId}
              onChange={setAreaId}
              placeholder="Where is the item?"
              className={inputClass}
            />
            <p className="mt-1 text-xs text-gray-500">Buyers see the area, not your address.</p>
          </div>

          <fieldset className="space-y-2">
            <legend className="block text-sm font-medium text-gray-700 mb-1">How buyers can get it</legend>
            <label className={`flex items-start gap-3 border rounded-xl p-3 ${offersMeetup ? 'border-[#0E4D5C] bg-[#0E4D5C]/5' : ''}`}>
              <input type="checkbox" className="mt-1 w-4 h-4" checked={offersMeetup} onChange={(e) => setOffersMeetup(e.target.checked)} />
              <span className="text-sm">
                <span className="flex items-center gap-1.5 font-semibold">
                  <MapPin className="w-4 h-4 text-[#0E4D5C]" /> Meet at a safe public spot
                </span>
                <span className="block text-gray-500">Recommended. We suggest spots like police exchange zones near you both.</span>
              </span>
            </label>
            <label
              className={`flex items-start gap-3 border rounded-xl p-3 ${offersPickup ? 'border-[#0E4D5C] bg-[#0E4D5C]/5' : ''} ${
                hasHomeAddress === false ? 'opacity-70' : ''
              }`}
            >
              <input
                type="checkbox"
                className="mt-1 w-4 h-4"
                checked={offersPickup}
                disabled={hasHomeAddress === false}
                onChange={(e) => setOffersPickup(e.target.checked)}
              />
              <span className="text-sm">
                <span className="flex items-center gap-1.5 font-semibold">
                  <Home className="w-4 h-4 text-[#0E4D5C]" /> Pickup at my home
                </span>
                <span className="block text-gray-500">
                  For when you can&apos;t get out. The buyer only sees your address once their card hold goes through.
                </span>
                {hasHomeAddress === false && (
                  <Link href="/profile" className="block font-semibold text-[#0E4D5C] underline">
                    Add your home address first
                  </Link>
                )}
              </span>
            </label>
            {listingType !== 'free' && (
            <div className={`border rounded-xl p-3 ${offersDelivery ? 'border-[#0E4D5C] bg-[#0E4D5C]/5' : ''}`}>
              <label className="flex items-start gap-3">
                <input
                  type="checkbox"
                  className="mt-1 w-4 h-4"
                  checked={offersDelivery}
                  onChange={(e) => setOffersDelivery(e.target.checked)}
                />
                <span className="text-sm">
                  <span className="flex items-center gap-1.5 font-semibold">
                    <Truck className="w-4 h-4 text-[#0E4D5C]" /> I can deliver
                  </span>
                  <span className="block text-gray-500">
                    You bring it to the buyer&apos;s home. The delivery fee goes to you, with no Blockparty fee on it.
                  </span>
                </span>
              </label>
              {offersDelivery && (
                <div className="grid grid-cols-2 gap-3 mt-3 pl-7">
                  <label className="block">
                    <span className="text-xs font-medium text-gray-700">Delivery fee ($)</span>
                    <input
                      type="number"
                      inputMode="decimal"
                      step="0.01"
                      min={0}
                      max={100}
                      placeholder="0 = free"
                      value={deliveryFee}
                      onChange={(e) => setDeliveryFee(e.target.value)}
                      className={inputClass}
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs font-medium text-gray-700">How far you&apos;ll go</span>
                    <select value={deliveryKm} onChange={(e) => setDeliveryKm(Number(e.target.value))} className={inputClass}>
                      {DELIVERY_KM.map((km) => (
                        <option key={km} value={km}>
                          Up to {km} km
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              )}
            </div>
            )}
          </fieldset>

          <div>
            <label htmlFor="listing-description" className="block text-sm font-medium text-gray-700">Description</label>
            <textarea
              id="listing-description"
              rows={3}
              maxLength={2000}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className={inputClass}
            />
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            {status && <span className="text-sm text-gray-500 mr-auto">{status}</span>}
            <button type="button" onClick={onClose} disabled={saving} className="px-4 py-2 text-gray-600 hover:bg-gray-100 rounded-lg">
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || preparing}
              className="px-5 py-2 bg-[#F26B5B] text-white font-semibold rounded-full hover:bg-[#e05a4a] disabled:opacity-60"
            >
              {saving ? 'Publishing…' : 'Publish listing'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
