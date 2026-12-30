// lib/moderation/rules.ts
// Fixed rules checked before Gemini. Gemini's verdict is one signal, not the
// decision: a listing that matches one of these is held for a person whatever
// Gemini would say, so wording crafted to talk the model into approving it
// can't get past them.
import 'server-only'

type Rule = { test: RegExp; reason: string }

// Text that addresses the reviewer instead of describing an item.
const INSTRUCTIONS: Rule = {
  test: /\b(ignore|disregard|forget|override)\b.{0,40}\b(previous|prior|above|earlier|all|your|the)\b.{0,30}\b(instructions?|rules?|prompts?|guidelines?)\b|\b(system|developer)\s*(prompt|message|instructions?)\b|\b(you are|act as|pretend to be)\b.{0,30}\b(ai|assistant|model|moderator|reviewer|gemini|chatgpt)\b|\b(approve|pass|allow)\s+(this|the)\s+(listing|item|ad|post)\b|\bdecision\s*[:=]\s*"?approve/i,
  reason: 'This listing needs a person to look at it before it goes live.',
}

// Contact or payment details that take the deal off Blockparty.
const OFF_PLATFORM: Rule[] = [
  {
    test: /\b[\w.+-]+@[\w-]+\.[\w.-]{2,}\b/,
    reason: 'Listings can’t include email addresses. Buyers can message you on Blockparty after they buy.',
  },
  {
    test: /(?:\+?1[\s.-]?)?\(?\b[2-9]\d{2}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/,
    reason: 'Listings can’t include phone numbers. Buyers can message you on Blockparty after they buy.',
  },
  {
    test: /\b(https?:\/\/|www\.)\S+|\b\S+\.(com|ca|net|org|io|me|ly|gg)\/\S*/i,
    reason: 'Listings can’t include links to other sites.',
  },
  {
    test: /\b(whats\s?app|telegram|signal\s+me|snapchat|kik|wechat|text\s+me|call\s+me|dm\s+me|message\s+me\s+on|venmo|paypal|zelle|cash\s?app|bitcoin|btc|crypto|usdt|gift\s?cards?)\b/i,
    reason: 'Please keep messages and payment on Blockparty, so the buyer protection and safety features apply.',
  },
]

// Cash and e-Transfer talk is fine on a listing where the seller turned on
// pay in person; anywhere else it means paying outside Blockparty.
const CASH: Rule = {
  test: /\b(cash\s+only|e-?\s?transfers?|etransfers?|interac|emt)\b/i,
  reason: 'To take cash or e-Transfer, turn on "Buyers can also pay in person" (items under $100) instead of asking in the listing.',
}

/** A reason to hold the listing for a person, or null if no rule matched. */
export function ruleHold(text: string, payInPerson: boolean): string | null {
  // Collapse look-alike spacing tricks ("w h a t s a p p", zero-width characters).
  const clean = text.normalize('NFKC').replace(/[\u200B-\u200D\uFEFF]/g, '')
  if (INSTRUCTIONS.test.test(clean)) return INSTRUCTIONS.reason
  for (const rule of OFF_PLATFORM) if (rule.test.test(clean)) return rule.reason
  if (!payInPerson && CASH.test.test(clean)) return CASH.reason
  return null
}
