// app/protection/page.tsx
// "How your money is protected": card holds that are only charged at the
// handoff, card details kept by Stripe, verified sellers, what happens when
// something goes wrong, what paying in person does and doesn't cover, and the
// scams the site is built to stop. Linked from the homepage's floating button,
// the footer and the payment screens. Keep it in step with the terms.
import type { Metadata } from 'next'
import Link from 'next/link'
import {
  AlertTriangle,
  Banknote,
  BadgeCheck,
  CreditCard,
  KeyRound,
  Lock,
  ShieldCheck,
  Undo2,
} from 'lucide-react'
import { SiteHeader } from '@/components/SiteHeader'
import { SiteFooter } from '@/components/SiteFooter'
import { StripeBadge } from '@/components/StripeBadge'
import { formatCents } from '@/lib/money'
import { PAY_IN_PERSON_MAX_CENTS } from '@/lib/purchase-rules'

export const metadata: Metadata = {
  title: 'How your money is protected',
  description:
    'Nobody gets paid until you’ve seen the item in person. How Blockparty holds your payment, keeps your card details safe and handles problems.',
}

const CARD_STEPS = [
  {
    icon: CreditCard,
    title: 'You buy: we place a hold',
    body: 'When you buy or win, we put a hold on your card for the price. Nothing is charged yet, and the seller gets nothing yet.',
  },
  {
    icon: ShieldCheck,
    title: 'You meet and check the item',
    body: 'Meet at a public spot (or pickup or delivery, if the seller offers it). Look the item over properly before anything else happens.',
  },
  {
    icon: KeyRound,
    title: 'Happy? Show your code',
    body: 'Your order page has a 6-digit handoff code. The seller enters it, and only then is your card charged and the seller paid.',
  },
  {
    icon: Undo2,
    title: 'Not happy? Keep the code',
    body: 'If the item isn’t as described, don’t give the code. Cancel the order and the hold is released. You’re never charged for an item you didn’t accept.',
  },
]

const SCAMS = [
  ['Fake payment screenshots', 'Sellers see the payment go through in the app, so there’s nothing to fake.'],
  ['Paying before you’ve seen it', 'Your card is only charged at the handoff, after you’ve checked the item.'],
  ['Overpayment and “courier” tricks', 'Everything changes hands locally, in person. There’s no shipping and no one to pay on someone’s behalf.'],
  ['Taking the deal off the site', 'Phone numbers and emails are never shown, and listings that ask buyers to text, email or pay another way are held for a person to check.'],
  ['Copied photos', 'Listings whose photos already appear on another member’s listing are held for a person to check.'],
  ['No-shows', 'Members who don’t turn up get strikes, and too many means they can’t buy or sell.'],
]

export default function ProtectionPage() {
  return (
    <div className="min-h-screen bg-[#FAF8F5] text-[#1E293B] flex flex-col">
      <SiteHeader />
      <main className="flex-1 max-w-4xl mx-auto px-6 py-10 space-y-12">
        <section className="text-center space-y-3">
          <span className="inline-flex w-14 h-14 rounded-full bg-[#0E4D5C] text-[#A8D5BA] items-center justify-center">
            <ShieldCheck className="w-7 h-7" aria-hidden />
          </span>
          <h1 className="text-3xl sm:text-4xl font-extrabold text-[#0E4D5C]">How your money is protected</h1>
          <p className="text-xl sm:text-2xl font-extrabold text-[#F26B5B]">Nobody gets paid until you’ve seen it in person.</p>
          <p className="max-w-2xl mx-auto text-slate-600">
            Online payment scams are getting more convincing. Blockparty is built around one thing a scammer can’t fake: you
            and the seller standing in the same place, with the item in your hands.
          </p>
        </section>

        <section className="space-y-5">
          <h2 className="text-2xl font-extrabold text-[#0E4D5C]">Paying by card</h2>
          <ol className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {CARD_STEPS.map(({ icon: Icon, title, body }, i) => (
              <li key={title} className="bg-white border rounded-2xl p-5 shadow-sm flex gap-4">
                <span className="w-11 h-11 shrink-0 rounded-full bg-[#A8D5BA]/50 text-[#0E4D5C] flex items-center justify-center">
                  <Icon className="w-5 h-5" aria-hidden />
                </span>
                <div>
                  <h3 className="font-bold">
                    {i + 1}. {title}
                  </h3>
                  <p className="text-sm text-slate-600 mt-1">{body}</p>
                </div>
              </li>
            ))}
          </ol>
          <p className="text-sm text-slate-600">
            If the seller cancels, or the handoff doesn’t happen before the order’s deadline, the order is cancelled and the
            hold is released. Some banks take a few days to drop a released hold from your statement.
          </p>
        </section>

        <section className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="bg-white border rounded-2xl p-6 shadow-sm space-y-2">
            <h2 className="flex items-center gap-2 text-lg font-extrabold text-[#0E4D5C]">
              <Lock className="w-5 h-5" aria-hidden /> Your card details stay with Stripe
            </h2>
            <p className="text-sm text-slate-600">
              You type your card into Stripe’s secure fields. The number goes straight to Stripe, a certified payment
              processor used by millions of businesses, and never touches Blockparty’s servers. We can’t see your full card
              number. Your bank may ask you to confirm a payment (3D Secure).
            </p>
            <StripeBadge />
          </div>
          <div className="bg-white border rounded-2xl p-6 shadow-sm space-y-2">
            <h2 className="flex items-center gap-2 text-lg font-extrabold text-[#0E4D5C]">
              <BadgeCheck className="w-5 h-5" aria-hidden /> Sellers are verified
            </h2>
            <p className="text-sm text-slate-600">
              Anyone selling for money verifies their identity and bank account with Stripe before they can be paid, so we
              always know who received the money. A new seller’s first payouts are sent a few days after the handoff, which
              gives us time to step in if a payment turns out to be fraudulent.
            </p>
          </div>
        </section>

        <section className="bg-white border rounded-2xl p-6 shadow-sm space-y-3">
          <h2 className="flex items-center gap-2 text-lg font-extrabold text-[#0E4D5C]">
            <AlertTriangle className="w-5 h-5" aria-hidden /> If something goes wrong after the handoff
          </h2>
          <ul className="text-sm text-slate-600 space-y-2 list-disc pl-5">
            <li>
              Report the other member from the ⋯ menu on the order page. Our team looks at every report, and can refund a card payment and take back
              the seller’s payout where our{' '}
              <Link href="/terms" className="underline text-[#0E4D5C]">
                terms
              </Link>{' '}
              allow it.
            </li>
            <li>
              We keep a private record of each handoff (the time the code was entered, where it happened, and the order’s
              messages) so a dispute can be settled on the facts.
            </li>
            <li>Your card issuer’s own chargeback rights still apply to card payments.</li>
          </ul>
        </section>

        <section className="rounded-2xl border-2 border-[#2E8B57]/40 bg-[#2E8B57]/5 p-6 space-y-3">
          <h2 className="flex items-center gap-2 text-lg font-extrabold text-[#2E8B57]">
            <Banknote className="w-5 h-5" aria-hidden /> Paying in person (optional, under {formatCents(PAY_IN_PERSON_MAX_CENTS)})
          </h2>
          <p className="text-sm text-slate-700">
            Some sellers let you pay cash or e-Transfer at the handoff for items under {formatCents(PAY_IN_PERSON_MAX_CENTS)}.
            There’s no Blockparty fee, and you still get the meetup tools, handoff code, reviews and strikes. But Blockparty
            doesn’t handle that money, so <strong>we can’t refund it and there’s no chargeback</strong>.
          </p>
          <ul className="text-sm text-slate-700 space-y-1 list-disc pl-5">
            <li>Never send money before you meet and have checked the item.</li>
            <li>Sellers: wait until an e-Transfer shows in your own bank account. A screenshot isn’t proof.</li>
            <li>Want the protection? Pay by card instead. Every item can be bought by card.</li>
          </ul>
        </section>

        <section className="space-y-4">
          <h2 className="text-2xl font-extrabold text-[#0E4D5C]">Scams we’re built to stop</h2>
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {SCAMS.map(([name, how]) => (
              <div key={name} className="bg-white border rounded-2xl p-5 shadow-sm">
                <dt className="font-bold">{name}</dt>
                <dd className="text-sm text-slate-600 mt-1">{how}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="bg-[#0E4D5C] text-white rounded-2xl p-6 space-y-2">
          <h2 className="text-lg font-extrabold">We’ll never ask for your password or card number</h2>
          <p className="text-sm text-white/85">
            Not by email, text or phone, and not in a message on Blockparty. If anyone asks, it isn’t us: report the message
            and don’t reply. Payments only ever happen on blockpartymarketplace.com, on your order page.
          </p>
        </section>

        <p className="text-center">
          <Link href="/listings" className="inline-flex px-6 py-3 rounded-full bg-[#F26B5B] text-white font-bold hover:bg-[#e05848]">
            Browse listings
          </Link>
        </p>
      </main>
      <SiteFooter />
    </div>
  )
}
