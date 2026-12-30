// lib/purchase-rules.ts
// How long a buyer can undo a Buy Now purchase after it goes through.
// The seller is only told about the sale once this window has passed.
export const BUY_NOW_CANCEL_WINDOW_SECONDS = 5 * 60

// Extra time the server allows past the countdown shown to the buyer, so a
// click right at 0:01 on a slow connection still counts.
export const CANCEL_GRACE_SECONDS = 30

// Pay in person: a seller can let buyers of a Buy Now item under this price
// pay cash or e-Transfer at the meetup instead of by card (enforced in the
// database by listing_pay_in_person_check and buy_in_person).
export const PAY_IN_PERSON_MAX_CENTS = 100_00

export function payInPersonAllowed(priceCents: number | null | undefined): boolean {
  return typeof priceCents === 'number' && priceCents > 0 && priceCents < PAY_IN_PERSON_MAX_CENTS
}
