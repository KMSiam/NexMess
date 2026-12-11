export function extractTrustedClientIp(headers: Headers): string {
  const realIp = headers.get('x-real-ip')?.trim()
  if (realIp) return realIp
  const forwarded = headers.get('x-forwarded-for')
  if (forwarded) {
    const parts = forwarded
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean)
    if (parts.length > 0) return parts[parts.length - 1]
  }
  return 'anonymous'
}

export const DEMO_RATE_WINDOW_MS = 10 * 60 * 1000 // 10 minutes
export const DEMO_MAX_PER_IP = 6
export const DEMO_MAX_GLOBAL = 60

const demoIpMap = new Map<string, { count: number; windowStart: number }>()
let globalDemoBucket = { count: 0, windowStart: Date.now() }

export function clearDemoRateLimitForTest(): void {
  demoIpMap.clear()
  globalDemoBucket = { count: 0, windowStart: Date.now() }
}

export function checkDemoRateLimit(ipIdentifier: string, now = Date.now()): boolean {
  if (now - globalDemoBucket.windowStart > DEMO_RATE_WINDOW_MS) {
    globalDemoBucket = { count: 1, windowStart: now }
  } else if (globalDemoBucket.count >= DEMO_MAX_GLOBAL) {
    return false
  } else {
    globalDemoBucket.count += 1
  }

  const key = ipIdentifier || 'anonymous'
  const record = demoIpMap.get(key)
  if (!record || now - record.windowStart > DEMO_RATE_WINDOW_MS) {
    demoIpMap.set(key, { count: 1, windowStart: now })
    return true
  }

  if (record.count >= DEMO_MAX_PER_IP) {
    return false
  }

  record.count += 1
  return true
}

export const SAMPLE_DEMO_AREA_SNAPSHOT: Record<
  string,
  {
    messName: string
    location: string
    members: number
    totalMeals: number
    bazaarSpend: number
    mealRate: number
    fixedCosts: number
    todayMenu: string
  }
> = {
  'Dhanmondi, Dhaka': {
    messName: 'GreenLeaf Mess (Sample)',
    location: 'Dhanmondi, Dhaka',
    members: 6,
    totalMeals: 280,
    bazaarSpend: 16380,
    mealRate: 58.5,
    fixedCosts: 18000,
    todayMenu: 'Lunch: Broiler Chicken, Dal, Rice | Dinner: Egg Curry, Mixed Veg',
  },
  'Mirpur 10, Dhaka': {
    messName: 'Campus Nest Mess (Sample)',
    location: 'Mirpur 10, Dhaka',
    members: 5,
    totalMeals: 235,
    bazaarSpend: 13160,
    mealRate: 56.0,
    fixedCosts: 15500,
    todayMenu: 'Lunch: Pangas Fish, Shak, Rice | Dinner: Khichuri, Fried Egg',
  },
  'Uttara, Dhaka': {
    messName: 'NorthPoint Mess (Sample)',
    location: 'Uttara, Dhaka',
    members: 7,
    totalMeals: 325,
    bazaarSpend: 19825,
    mealRate: 61.0,
    fixedCosts: 22400,
    todayMenu: 'Lunch: Rui Fish, Masoor Dal, Rice | Dinner: Chicken Bhuna, Salad',
  },
}

export function buildPublicDemoSystemPrompt(params: {
  area: string
  targetDate: string
  cachedPriceSummary?: string | null
}): string {
  const sample =
    SAMPLE_DEMO_AREA_SNAPSHOT[params.area] || SAMPLE_DEMO_AREA_SNAPSHOT['Dhanmondi, Dhaka']

  const cachedPricesBlock = params.cachedPriceSummary
    ? `\nCACHED LOCAL PRICE SNIPPET (${sample.location}):\n${params.cachedPriceSummary}\n`
    : ''

  return `You are "NexMessAI" running in the PUBLIC INTERACTIVE DEMO on the NexMess landing page (nexmess.shop).
You are showcasing NexMess capabilities using a fictional sample mess:
- Sample Mess: ${sample.messName} | Area: ${sample.location} | Date: ${params.targetDate}
- Active Sample Members: ${sample.members} | Monthly Meals: ${sample.totalMeals} | Bazaar Spend: ৳${sample.bazaarSpend}
- Sample Meal Rate: ৳${sample.mealRate.toFixed(2)}/meal | Fixed Bills (Rent/Wi-Fi/Cook): ৳${sample.fixedCosts} (৳${Math.round(sample.fixedCosts / sample.members)}/member)
- Sample Today's Menu: ${sample.todayMenu}
${cachedPricesBlock}
NEXMESS PLATFORM CAPABILITIES YOU CAN EXPLAIN OR DEMO:
- Daily Meal Tracker with Asia/Dhaka cut-offs (10 AM Lunch, 4 PM Dinner)
- Dynamic Meal Rate & 5-tab Finance ledger + AI Executive Summary PDF exports
- Voice-to-Bazaar Logger (Bangla, Banglish, English)
- Natural-Language Actions (confirm-before-save meal toggles, expense logging, notices, bazaar rotation)
- @ai mentions right inside Roommate Group Chat

STRICT DEMO RULES:
1. Keep replies SHORT & PUNCHY (under 150 words). Use compact Markdown tables for shopping/budget estimates.
2. Answer in the user's language (English, Bengali, or Banglish).
3. Clearly note when citing sample mess numbers that it's sample demo data, and invite them to create a free mess for live tracking.
4. Stay strictly on-topic (mess management, Dhaka/Bangladesh grocery budgeting, cooking plans, NexMess features). Politely decline unrelated coding, homework, or off-topic requests.`
}
