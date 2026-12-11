export const VALID_EXPENSE_CATEGORIES = [
  'bazaar',
  'utilities',
  'electricity',
  'water',
  'gas',
  'internet',
  'maid',
  'waste',
  'rent',
  'other',
] as const

export type ValidExpenseCategory = (typeof VALID_EXPENSE_CATEGORIES)[number]

export interface VoiceBazaarItem {
  name: string
  qty?: string
  price?: number
}

export interface ParsedVoiceBazaar {
  amount: number
  category: ValidExpenseCategory
  description: string
  transcript: string
  items: VoiceBazaarItem[]
  confidence: 'high' | 'medium' | 'low'
}

const CATEGORY_ALIASES: Record<string, ValidExpenseCategory> = {
  bazaar: 'bazaar',
  bazar: 'bazaar',
  grocery: 'bazaar',
  groceries: 'bazaar',
  market: 'bazaar',
  food: 'bazaar',
  vegetable: 'bazaar',
  vegetables: 'bazaar',
  utilities: 'utilities',
  utility: 'utilities',
  electricity: 'electricity',
  electric: 'electricity',
  current: 'electricity',
  water: 'water',
  pani: 'water',
  wasa: 'water',
  gas: 'gas',
  internet: 'internet',
  wifi: 'internet',
  broadband: 'internet',
  maid: 'maid',
  cook: 'maid',
  khala: 'maid',
  bua: 'maid',
  waste: 'waste',
  moyla: 'waste',
  garbage: 'waste',
  rent: 'rent',
  vara: 'rent',
  other: 'other',
}

export function normalizeExpenseCategory(raw?: string | null): ValidExpenseCategory {
  const key = (raw || '').trim().toLowerCase()
  if ((VALID_EXPENSE_CATEGORIES as readonly string[]).includes(key)) {
    return key as ValidExpenseCategory
  }
  return CATEGORY_ALIASES[key] || 'bazaar'
}

export function isSupportedVoiceMimeType(mimeType: string): boolean {
  const clean = (mimeType || '').split(';')[0].trim().toLowerCase()
  return (
    clean === 'audio/webm' ||
    clean === 'audio/mp4' ||
    clean === 'audio/mpeg' ||
    clean === 'audio/mp3' ||
    clean === 'audio/ogg' ||
    clean === 'audio/wav' ||
    clean === 'audio/x-wav' ||
    clean === 'audio/aac'
  )
}

export function buildVoiceBazaarSystemPrompt(languageHint = 'auto'): string {
  return `You are a bilingual Bangladeshi/South Asian mess bazaar expense parser for NexMess.
The user will provide voice audio and/or a transcript in Bengali (বাংলা), Banglish (romanized Bengali like "murgir mangsho 2 kg 440 taka, peyaj 2 kg 110, dim 1 hali 52"), or English.

Extract structured expense details and return ONLY a valid JSON object matching this exact schema:
{
  "transcript": "clean verbatim transcript of what the user said (preserve Bengali or English cleanly)",
  "items": [
    { "name": "Broiler Chicken", "qty": "2 kg", "price": 440 }
  ],
  "amount": 602,
  "category": "bazaar",
  "description": "Broiler Chicken 2kg (440), Onion 2kg (110), Eggs 4pcs (52)",
  "confidence": "high"
}

RULES:
1. "category" MUST be one of: bazaar, utilities, electricity, water, gas, internet, maid, waste, rent, other. Default to "bazaar" for groceries/vegetables/meat/fish/spices/rice/oil.
2. Calculate "amount" accurately: if the speaker states item prices without saying a grand total, sum the item prices! If they state a total (e.g. "mot 650 taka"), use the stated total unless clearly inconsistent. Convert Bengali numerals (১, ২, ৩...) and Bengali number words (একশ, দেড়শ, দুইশ, আড়াইশ, পাঁচশ, এক হাজার) into standard numbers.
3. Understand Bangladeshi units accurately: 1 hali = 4 pcs, 1 dozen = 12 pcs, 1 kg, 500 gm / adha kg, 1 poa = 250g, 1 liter.
4. Keep "description" concise, readable, and under 320 characters. Include item names, quantities, and per-item prices if spoken. Prefer clean English or Bengali matching languageHint ("${languageHint}").
5. If no positive amount can be determined at all, set "amount": 0 and "confidence": "low".
6. Output ONLY valid JSON. No markdown fences, no commentary.`
}

function round2(val: number): number {
  return Math.round(val * 100) / 100
}

export function sanitizeParsedVoiceBazaar(
  raw: unknown,
  fallbackTranscript = ''
): ParsedVoiceBazaar | null {
  if (!raw || typeof raw !== 'object') return null
  const obj = raw as Record<string, unknown>

  const rawItems = Array.isArray(obj.items) ? obj.items.slice(0, 25) : []
  const items: VoiceBazaarItem[] = []
  let itemsSum = 0

  for (const entry of rawItems) {
    if (!entry || typeof entry !== 'object') continue
    const itemObj = entry as Record<string, unknown>
    const name = typeof itemObj.name === 'string' ? itemObj.name.trim().slice(0, 80) : ''
    if (!name) continue

    const qty = typeof itemObj.qty === 'string' && itemObj.qty.trim()
      ? itemObj.qty.trim().slice(0, 40)
      : undefined

    const numPrice = Number(itemObj.price)
    const price = Number.isFinite(numPrice) && numPrice > 0 && numPrice <= 1_000_000
      ? round2(numPrice)
      : undefined

    if (price) itemsSum += price
    items.push({ name, ...(qty ? { qty } : {}), ...(price !== undefined ? { price } : {}) })
  }

  const parsedAmount = Number(obj.amount)
  let amount = 0
  if (Number.isFinite(parsedAmount) && parsedAmount > 0 && parsedAmount <= 1_000_000) {
    amount = round2(parsedAmount)
  } else if (itemsSum > 0 && itemsSum <= 1_000_000) {
    amount = round2(itemsSum)
  }

  const category = normalizeExpenseCategory(
    typeof obj.category === 'string' ? obj.category : undefined
  )

  const transcript =
    typeof obj.transcript === 'string' && obj.transcript.trim()
      ? obj.transcript.trim().slice(0, 1000)
      : fallbackTranscript.trim().slice(0, 1000)

  let description =
    typeof obj.description === 'string' ? obj.description.trim().slice(0, 500) : ''

  if (!description && items.length > 0) {
    description = items
      .map((item) => {
        const qtyPart = item.qty ? ` ${item.qty}` : ''
        const pricePart = item.price !== undefined ? ` (৳${item.price})` : ''
        return `${item.name}${qtyPart}${pricePart}`
      })
      .join(', ')
      .slice(0, 500)
  }

  if (!description && transcript) {
    description = transcript.slice(0, 500)
  }

  const rawConfidence = typeof obj.confidence === 'string' ? obj.confidence.toLowerCase() : ''
  const confidence: 'high' | 'medium' | 'low' =
    rawConfidence === 'high' || rawConfidence === 'medium' || rawConfidence === 'low'
      ? rawConfidence
      : amount > 0 && items.length > 0
        ? 'high'
        : amount > 0
          ? 'medium'
          : 'low'

  return {
    amount,
    category,
    description,
    transcript,
    items,
    confidence,
  }
}
