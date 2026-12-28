import type { Filters, SortMode } from '../types'
import { formatMoney, formatQuantity } from '../utils/products'

export type Language = 'en' | 'hi' | 'hinglish'
export type LanguagePref = 'auto' | Language

const HINGLISH_HINTS = new Set([
  'haan',
  'nahi',
  'nahin',
  'mujhe',
  'dikhao',
  'dikha',
  'dikhaiye',
  'batao',
  'bataiye',
  'chahiye',
  'chaiye',
  'wala',
  'wali',
  'wale',
  'walo',
  'agla',
  'agle',
  'agley',
  'agli',
  'pichla',
  'pichhla',
  'pichle',
  'pehla',
  'pehle',
  'doosra',
  'dosra',
  'dusra',
  'teesra',
  'tisra',
  'chautha',
  'chauta',
  'panchva',
  'panchwa',
  'chhatha',
  'chhata',
  'saatva',
  'aathva',
  'nauva',
  'dasva',
  'shuru',
  'karo',
  'kro',
  'kardo',
  'hatao',
  'hata',
  'nikalo',
  'sasta',
  'sasti',
  'saste',
  'kitna',
  'kitne',
  'kitni',
  'kaun',
  'kaunsa',
  'kaunsi',
  'iska',
  'iski',
  'iske',
  'kya',
  'kis',
  'andar',
  'ander',
  'upar',
  'neeche',
  'niche',
  'zyada',
  'jada',
  'kam',
  'daam',
  'keemat',
  'rupaye',
  'rupay',
  'kilo',
  'bechta',
  'dukandar',
  'dukaan',
  'dukan',
  'samajh',
  'sunai',
  'diya',
  'boliye',
  'dijiye',
  'dedo',
  'lao',
  'laado',
  'saare',
  'sari',
  'sabhi',
  'abhi',
  'bhai',
  'yaar',
  'mat',
  'ruko',
])

/** Pick reply language from explicit preference or simple script/word heuristics. */
export function detectLanguage(text: string, pref: LanguagePref = 'auto'): Language {
  if (pref !== 'auto') return pref
  if (/[\u0900-\u097F]/.test(text)) return 'hi'
  const words = text.toLowerCase().match(/[a-z]+/g) ?? []
  if (words.some((word) => HINGLISH_HINTS.has(word))) return 'hinglish'
  return 'en'
}

export interface Replies {
  heardLabel: string
  understoodLabel: string
  nothingHeard: string
  showingProduct: (p: { name: string; rank: number; total: number }) => string
  sortedCheapest: (first: string) => string
  resetDone: string
  unknownCommand: string
  emptyHeard: string
  busy: string
  noResultsToNavigate: string
  noProductsToSort: string
  noProductsToOrder: string
  noFocusedProduct: string
  noSearchForRefine: string
  outOfRange: (rank: number, total: number) => string
  answerPrice: (price: string) => string
  answerPricePerUnit: (price: string, label: string) => string
  answerNoPricePerUnit: (price: string) => string
  answerBrand: (value: string) => string
  answerCategory: (value: string) => string
  answerPackSize: (value: string) => string
  answerSeller: string
  notAvailable: string
  refineDone: (summary: string, product: string, count: number) => string
  refineNoMatch: string
  refineError: (message: string) => string
  searchDone: (query: string, count: number) => string
  searchNoMatch: (query: string) => string
  searchFailed: (message: string) => string
  actionUnavailable: string
  confirmAccepted: string
  confirmCancelled: string
  confirmRepeat: (prompt: string) => string
  confirmAddToCart: (product: string) => string
  confirmPlaceOrder: (count: number) => string
  confirmAcceptedUnavailable: string
  wakeAck: string
  wakeNeeded: string
}

const EN: Replies = {
  heardLabel: 'Heard',
  understoodLabel: 'Understood',
  nothingHeard: 'nothing heard',
  showingProduct: ({ name, rank, total }) =>
    `Showing #${rank} of ${total}: ${name}.`,
  sortedCheapest: (first) => `Sorted cheapest first. Showing ${first}.`,
  resetDone: 'Cleared. Start a new search.',
  unknownCommand:
    'I didn\'t understand that. Try "next", "cheaper ones", or "start over".',
  emptyHeard: 'I couldn\'t hear anything. Try: "10 kg toor dal under 900".',
  busy: 'Still searching — please wait a moment.',
  noResultsToNavigate: 'No products to move through. Search for something first.',
  noProductsToSort: 'No products to sort. Search for something first.',
  noProductsToOrder: 'No products to order. Search for something first.',
  noFocusedProduct: 'No product is selected. Search for something first.',
  noSearchForRefine: 'No previous search to refine. Search for something first.',
  outOfRange: (rank, total) =>
    `There is no item #${rank}. Only ${total} results are available.`,
  answerPrice: (price) => `Price: ${price}.`,
  answerPricePerUnit: (price, label) => `${price} per ${label}.`,
  answerNoPricePerUnit: (price) =>
    `Price per unit isn't available for this pack. Pack price: ${price}.`,
  answerBrand: (value) => `Brand: ${value}.`,
  answerCategory: (value) => `Category: ${value}.`,
  answerPackSize: (value) => `Pack size: ${value}.`,
  answerSeller: 'Seller information isn\'t available yet.',
  notAvailable: 'not specified',
  refineDone: (summary, product, count) =>
    `${summary} → ${count} products. Showing ${product}.`,
  refineNoMatch: 'No products matched that. Keeping the previous results.',
  refineError: (message) =>
    `Couldn't update the search: ${message}. Keeping the previous results.`,
  searchDone: (query, count) => `Searched for "${query}" → ${count} products.`,
  searchNoMatch: (query) => `No products matched "${query}".`,
  searchFailed: (message) => `The search failed: ${message}.`,
  actionUnavailable: "Cart and ordering aren't available yet.",
  confirmAccepted: 'Confirmed.',
  confirmCancelled: 'Cancelled.',
  confirmRepeat: (prompt) => `Please answer yes or no. ${prompt}`,
  confirmAddToCart: (product) =>
    `Add ${product} to the cart? Say yes or no.`,
  confirmPlaceOrder: (count) =>
    `Place the order for ${count} ${count === 1 ? 'product' : 'products'}? Say yes or no.`,
  confirmAcceptedUnavailable:
    "Confirmed, but cart and ordering aren't available yet.",
  wakeAck: "Yes, I'm listening.",
  wakeNeeded: 'Say "Hey QuickCart" to wake the voice assistant.',
}

const HI: Replies = {
  heardLabel: 'सुना',
  understoodLabel: 'समझा',
  nothingHeard: 'कुछ नहीं',
  showingProduct: ({ name, rank, total }) =>
    `#${rank}/${total} दिखा रहे हैं: ${name}.`,
  sortedCheapest: (first) => `सबसे सस्ते पहले. दिखा रहे हैं: ${first}.`,
  resetDone: 'साफ कर दिया. नई सर्च करें.',
  unknownCommand:
    'मैं समझ नहीं पाया. "next", "cheaper ones" या "start over" कहें.',
  emptyHeard: 'मुझे कुछ सुनाई नहीं दिया. ऐसे कहें: "10 kg toor dal under 900".',
  busy: 'सर्च चल रही है — कृपया थोड़ा इंतज़ार करें.',
  noResultsToNavigate: 'आगे बढ़ने के लिए कोई प्रोडक्ट नहीं है. पहले कुछ सर्च करें.',
  noProductsToSort: 'सॉर्ट करने के लिए कोई प्रोडक्ट नहीं है. पहले कुछ सर्च करें.',
  noProductsToOrder: 'ऑर्डर करने के लिए कोई प्रोडक्ट नहीं है. पहले कुछ सर्च करें.',
  noFocusedProduct: 'कोई प्रोडक्ट चुना नहीं गया है. पहले कुछ सर्च करें.',
  noSearchForRefine: 'पिछली कोई सर्च नहीं है. पहले कुछ सर्च करें.',
  outOfRange: (rank, total) =>
    `नंबर ${rank} का आइटम नहीं है. सिर्फ़ ${total} नतीजे हैं.`,
  answerPrice: (price) => `कीमत: ${price}.`,
  answerPricePerUnit: (price, label) => {
    const hindiLabel =
      label === 'kg' ? 'किलो' : label === 'litre' ? 'लीटर' : label
    return `${price} प्रति ${hindiLabel}.`
  },
  answerNoPricePerUnit: (price) =>
    `इस पैक की प्रति-यूनिट कीमत नहीं है. पैक की कीमत: ${price}.`,
  answerBrand: (value) => `ब्रांड: ${value}.`,
  answerCategory: (value) => `श्रेणी: ${value}.`,
  answerPackSize: (value) => `पैक साइज़: ${value}.`,
  answerSeller: 'विक्रेता की जानकारी अभी उपलब्ध नहीं है.',
  notAvailable: 'नहीं बताया गया',
  refineDone: (summary, product, count) =>
    `${summary} → ${count} प्रोडक्ट. दिखा रहे हैं: ${product}.`,
  refineNoMatch: 'कोई प्रोडक्ट नहीं मिला. पिछले नतीजे वैसे ही हैं.',
  refineError: (message) =>
    `सर्च अपडेट नहीं हो पाई: ${message}. पिछले नतीजे वैसे ही हैं.`,
  searchDone: (query, count) => `"${query}" के लिए ${count} प्रोडक्ट मिले.`,
  searchNoMatch: (query) => `"${query}" के लिए कोई प्रोडक्ट नहीं मिला.`,
  searchFailed: (message) => `सर्च फेल हो गई: ${message}.`,
  actionUnavailable: 'कार्ट और ऑर्डर अभी उपलब्ध नहीं हैं.',
  confirmAccepted: 'हो गया.',
  confirmCancelled: 'रद्द कर दिया.',
  confirmRepeat: (prompt) => `कृपया हाँ या नहीं कहें. ${prompt}`,
  confirmAddToCart: (product) =>
    `${product} को कार्ट में डालें? हाँ या नहीं कहें.`,
  confirmPlaceOrder: (count) =>
    `${count} प्रोडक्ट का ऑर्डर करें? हाँ या नहीं कहें.`,
  confirmAcceptedUnavailable:
    'कन्फर्म हो गया, लेकिन कार्ट और ऑर्डर अभी उपलब्ध नहीं हैं.',
  wakeAck: 'हाँ, बोलिए.',
  wakeNeeded: 'वॉइस असिस्टेंट जगाने के लिए "Hey QuickCart" कहें.',
}

const HINGLISH: Replies = {
  heardLabel: 'Suna',
  understoodLabel: 'Samjha',
  nothingHeard: 'kuch nahi',
  showingProduct: ({ name, rank, total }) =>
    `Dikha rahe hain #${rank}/${total}: ${name}.`,
  sortedCheapest: (first) => `Sabse saste pehle. Dikha rahe hain: ${first}.`,
  resetDone: 'Clear kar diya. Naya search karo.',
  unknownCommand:
    'Samajh nahi aaya. "next", "cheaper ones" ya "start over" bolo.',
  emptyHeard: 'Kuch sunai nahi diya. Aise boliye: "10 kg toor dal under 900".',
  busy: 'Search chal rahi hai — thoda wait karo.',
  noResultsToNavigate: 'Aage badhne ke liye koi product nahi hai. Pehle kuch search karo.',
  noProductsToSort: 'Sort karne ke liye koi product nahi hai. Pehle kuch search karo.',
  noProductsToOrder: 'Order karne ke liye koi product nahi hai. Pehle kuch search karo.',
  noFocusedProduct: 'Koi product select nahi hai. Pehle kuch search karo.',
  noSearchForRefine: 'Pichhli koi search nahi hai. Pehle kuch search karo.',
  outOfRange: (rank, total) =>
    `Number ${rank} ka item nahi hai. Sirf ${total} results hain.`,
  answerPrice: (price) => `Price: ${price}.`,
  answerPricePerUnit: (price, label) => `${price} per ${label}.`,
  answerNoPricePerUnit: (price) =>
    `Is pack ka per-unit price nahi hai. Pack price: ${price}.`,
  answerBrand: (value) => `Brand: ${value}.`,
  answerCategory: (value) => `Category: ${value}.`,
  answerPackSize: (value) => `Pack size: ${value}.`,
  answerSeller: 'Seller ki jaankari abhi nahi hai.',
  notAvailable: 'nahi bataya',
  refineDone: (summary, product, count) =>
    `${summary} → ${count} products. Dikha rahe hain ${product}.`,
  refineNoMatch: 'Koi product match nahi hua. Purane results waise hi hain.',
  refineError: (message) =>
    `Search update nahi hui: ${message}. Purane results waise hi hain.`,
  searchDone: (query, count) => `"${query}" ke liye ${count} products mile.`,
  searchNoMatch: (query) => `"${query}" ke liye koi product nahi mila.`,
  searchFailed: (message) => `Search fail ho gayi: ${message}.`,
  actionUnavailable: 'Cart aur order abhi available nahi hain.',
  confirmAccepted: 'Ho gaya.',
  confirmCancelled: 'Cancel kar diya.',
  confirmRepeat: (prompt) => `Haan ya na bolo. ${prompt}`,
  confirmAddToCart: (product) =>
    `${product} cart mein daalein? Haan ya na bolo.`,
  confirmPlaceOrder: (count) =>
    `${count} products ka order karein? Haan ya na bolo.`,
  confirmAcceptedUnavailable:
    'Confirm ho gaya, par cart aur order abhi available nahi hain.',
  wakeAck: 'Haan, boliye.',
  wakeNeeded: '"Hey QuickCart" bolo, phir command boliye.',
}

const REPLIES: Record<Language, Replies> = {
  en: EN,
  hi: HI,
  hinglish: HINGLISH,
}

export function getReplies(language: Language): Replies {
  return REPLIES[language]
}

interface PatchLabels {
  brand: string
  category: string
  minPrice: string
  maxPrice: string
  packSize: string
  removed: string
  priceLimitRemoved: string
  cheapestLabel: string
}

const PATCH_LABELS: Record<Language, PatchLabels> = {
  en: {
    brand: 'Brand',
    category: 'Category',
    minPrice: 'Min price',
    maxPrice: 'Max price',
    packSize: 'Pack size',
    removed: 'removed',
    priceLimitRemoved: 'price limit removed',
    cheapestLabel: 'cheapest first',
  },
  hi: {
    brand: 'ब्रांड',
    category: 'श्रेणी',
    minPrice: 'कम से कम कीमत',
    maxPrice: 'ज़्यादा से ज़्यादा कीमत',
    packSize: 'पैक साइज़',
    removed: 'हटाया',
    priceLimitRemoved: 'प्राइस लिमिट हटा दी',
    cheapestLabel: 'सबसे सस्ते पहले',
  },
  hinglish: {
    brand: 'Brand',
    category: 'Category',
    minPrice: 'Min price',
    maxPrice: 'Max price',
    packSize: 'Pack size',
    removed: 'hata diya',
    priceLimitRemoved: 'price limit hata di',
    cheapestLabel: 'sabse saste pehle',
  },
}

/** Human-readable summary of the filters a refinement changed. */
export function describePatch(patch: Partial<Filters>, language: Language): string {
  const labels = PATCH_LABELS[language]
  const parts: string[] = []

  if ('brand' in patch) {
    parts.push(
      patch.brand == null
        ? `${labels.brand} ${labels.removed}`
        : `${labels.brand}: ${patch.brand}`,
    )
  }

  if ('category' in patch) {
    parts.push(
      patch.category == null
        ? `${labels.category} ${labels.removed}`
        : `${labels.category}: ${patch.category}`,
    )
  }

  if ('pack_size' in patch) {
    parts.push(
      patch.pack_size == null
        ? `${labels.packSize} ${labels.removed}`
        : `${labels.packSize}: ${formatQuantity(patch.pack_size)}${
            patch.unit ? ` ${patch.unit}` : ''
          }`,
    )
  } else if ('unit' in patch && patch.unit != null) {
    parts.push(`${labels.packSize}: ${patch.unit}`)
  }

  const hasMin = 'min_price' in patch
  const hasMax = 'max_price' in patch
  if (hasMin && hasMax && patch.min_price == null && patch.max_price == null) {
    parts.push(labels.priceLimitRemoved)
  } else {
    if (hasMin) {
      parts.push(
        patch.min_price == null
          ? `${labels.minPrice} ${labels.removed}`
          : `${labels.minPrice}: ${formatMoney(patch.min_price)}`,
      )
    }
    if (hasMax) {
      parts.push(
        patch.max_price == null
          ? `${labels.maxPrice} ${labels.removed}`
          : `${labels.maxPrice}: ${formatMoney(patch.max_price)}`,
      )
    }
  }

  return parts.join(', ')
}

/** Summary of a refinement, including a local sort change if requested. */
export function describeRefinement(
  patch: Partial<Filters>,
  sort: SortMode | undefined,
  language: Language,
): string {
  const labels = PATCH_LABELS[language]
  const parts = [describePatch(patch, language)]
  if (sort === 'price_asc') parts.push(labels.cheapestLabel)
  return parts.filter(Boolean).join(', ')
}
