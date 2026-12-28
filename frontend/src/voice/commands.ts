import type { Filters, SortMode } from '../types'

export type AskTopic =
  | 'price'
  | 'price_per_unit'
  | 'brand'
  | 'category'
  | 'pack_size'
  | 'seller'

export interface PendingConfirmation {
  prompt: string
  action?: string
}

export interface CommandContext {
  brands?: string[]
  hasSearch?: boolean
  pendingConfirmation?: PendingConfirmation | null
}

export type Intent =
  | {
      type: 'navigate'
      target: 'next' | 'prev' | 'first' | 'last' | number
    }
  | { type: 'reset' }
  | { type: 'ask'; topic: AskTopic }
  | { type: 'refine'; patch: Partial<Filters>; sort?: SortMode }
  | { type: 'search'; query: string }
  | { type: 'confirm'; accepted: boolean | null }
  | { type: 'action'; action: 'add_to_cart' | 'place_order' }
  | { type: 'unknown'; empty?: boolean }

const FILLER_WORDS = new Set([
  'please',
  'plz',
  'show',
  'give',
  'me',
  'the',
  'a',
  'an',
  'only',
  'one',
  'ones',
  'item',
  'items',
  'product',
  'products',
  'option',
  'options',
  'result',
  'results',
  'list',
  'wala',
  'wali',
  'wale',
  'walo',
  'brand',
  'mujhe',
  'dikhao',
  'dikha',
  'dikha',
  'dikha do',
  'batao',
  'bata',
  'do',
  'de',
  'dedo',
  'karo',
  'kro',
  'kar',
  'jara',
  'zara',
  'koi',
  'saare',
  'sab',
  'sabse',
  'sari',
  'sabhi',
  'chahiye',
  'chaiye',
  'lao',
  'laado',
  'ab',
  'now',
  'pehle',
  'search',
  'filter',
  'filters',
  'updated',
  'update',
  'me',
  'mein',
  'ka',
  'ki',
  'ke',
  'ko',
  'se',
  'per',
  'kya',
  'hai',
  'hain',
  'h',
  'he',
  'kaun',
  'kaunsa',
  'kaunsi',
  'kis',
  'jaankari',
])

const YES_PHRASES = new Set([
  'yes',
  'yeah',
  'yep',
  'yup',
  'yes please',
  'yes do it',
  'do it',
  'confirm',
  'confirmed',
  'sure',
  'ok',
  'okay',
  'ok do it',
  'haan',
  'han',
  'ha',
  'haan ji',
  'han ji',
  'ji',
  'jee',
  'ji haan',
  'haan karo',
  'haan kar do',
  'karo',
  'kar do',
  'kardo',
  'theek hai',
  'thik hai',
  'bilkul',
  'add it',
])

const NO_PHRASES = new Set([
  'no',
  'nope',
  'nah',
  'no thanks',
  'no thank you',
  'cancel',
  'cancel it',
  'stop',
  'dont',
  'do not',
  'no do not',
  'nahi',
  'nahin',
  'na',
  'nahi karo',
  'mat karo',
  'rehne do',
  'cancel karo',
  'nahi chahiye',
  'mat',
])

const ORDINAL_WORDS: Record<string, number> = {
  second: 1,
  doosra: 1,
  dosra: 1,
  dusra: 1,
  doosri: 1,
  third: 2,
  teesra: 2,
  tisra: 2,
  teesri: 2,
  fourth: 3,
  chautha: 3,
  chauta: 3,
  chotha: 3,
  fifth: 4,
  panchva: 4,
  panchwa: 4,
  panchvi: 4,
  sixth: 5,
  chhatha: 5,
  chhata: 5,
  chhathi: 5,
  seventh: 6,
  saatva: 6,
  satva: 6,
  satvi: 6,
  eighth: 7,
  aathva: 7,
  athva: 7,
  aathvi: 7,
  ninth: 8,
  nauva: 8,
  navva: 8,
  nauvi: 8,
  tenth: 9,
  dasva: 9,
  daswa: 9,
  dasvi: 9,
}

const DEVANAGARI_DIGITS = '०१२३४५६७८९'

// Spoken pack-size numbers (English, Hinglish, and Hindi after Devanagari
// canonicalisation). These are only interpreted when followed by a unit so
// words like "do" in "order kar do" are not mistaken for the number two.
const WORD_NUMBERS: Record<string, number> = {
  one: 1,
  ek: 1,
  ik: 1,
  // Whisper occasionally drops the final k in a clipped "ek".
  e: 1,
  two: 2,
  do: 2,
  three: 3,
  teen: 3,
  tin: 3,
  four: 4,
  char: 4,
  chaar: 4,
  five: 5,
  paanch: 5,
  panch: 5,
  six: 6,
  chhe: 6,
  che: 6,
  chhah: 6,
  seven: 7,
  saat: 7,
  sat: 7,
  eight: 8,
  aath: 8,
  ath: 8,
  nine: 9,
  nau: 9,
  ten: 10,
  das: 10,
  dus: 10,
  half: 0.5,
  aadha: 0.5,
  adha: 0.5,
  dedh: 1.5,
  derh: 1.5,
}

const WORD_NUMBER_PATTERN = Object.keys(WORD_NUMBERS)
  .sort((a, b) => b.length - a.length)
  .join('|')

// Multi-word Hindi phrases are mapped to the same Hinglish/English words the
// deterministic command router already understands. Replies still use the
// original transcript's language (see detectLanguage).
const HINDI_PHRASES: Array<[RegExp, string]> = [
  [/फिर\s+से\s+शुरू/g, 'shuru se'],
  [/शुरू\s+से/g, 'shuru se'],
  [/नई\s+(?:खोज|सर्च)/g, 'new search'],
  [/फिर\s+से/g, 'shuru se'],
  [/प्राइस\s+लिमिट|कीमत\s+(?:सीमा|लिमिट)|भाव\s+सीमा/g, 'price limit'],
  [
    /(?:किलो|किलोग्राम|किग्रा)\s+(?:की|का|के)\s+(?:कीमत|दाम|रेट|भाव)/g,
    'price per kg',
  ],
  [
    /(?:कीमत|दाम|रेट|भाव)\s+प्रति\s+(?:किलो|किलोग्राम|किग्रा)/g,
    'price per kg',
  ],
  [
    /(?:लीटर|लिटर)\s+(?:की|का|के)\s+(?:कीमत|दाम|रेट|भाव)/g,
    'price per litre',
  ],
  [
    /(?:कीमत|दाम|रेट|भाव)\s+प्रति\s+(?:लीटर|लिटर)/g,
    'price per litre',
  ],
  [/कौन\s+सा\s+ब्रांड|कौनसा\s+ब्रांड/g, 'kaunsa brand'],
  [
    /कौन\s+सी\s+(?:श्रेणी|कैटेगरी)|कौनसी\s+(?:श्रेणी|कैटेगरी)/g,
    'kaunsi category',
  ],
  [/सबसे\s+(?:सस्ता|सस्ते|सस्ती)/g, 'sabse sasta'],
  [/से\s+ज़्यादा|से\s+ज्यादा|से\s+अधिक/g, 'se zyada'],
  [/से\s+कम/g, 'se kam'],
  [/के\s+अंदर/g, 'ke andar'],
  [/से\s+नीचे/g, 'se neeche'],
  [/प्रति\s+(?:किलो|किलोग्राम|किग्रा)/g, 'per kg'],
  [/प्रति\s+(?:लीटर|लिटर)/g, 'per l'],
  [/प्रति\s+ग्राम/g, 'per g'],
  [/प्रति\s+मिली(?:लीटर)?/g, 'per ml'],
  [/पैक\s+साइज़|पैक\s+साइज/g, 'pack size'],
  [/ऑर्डर\s+कर\s+दो|ऑर्डर\s+करो|ऑर्डर\s+दो/g, 'order kar do'],
  [
    /कार्ट\s+में\s+(?:डाल\s+दो|डालो|जोड़ो|जोड़\s+दो|रखो|रख\s+दो)/g,
    'cart mein daal do',
  ],
  [/कार्ट\s+में/g, 'cart mein'],
  [/रहने\s+दो/g, 'rehne do'],
  [/मत\s+करो/g, 'mat karo'],
  [/नहीं\s+करो/g, 'nahi karo'],
  [/हाँ\s+कर\s+दो|हाँ\s+करो|हां\s+कर\s+दो|हां\s+करो/g, 'haan kar do'],
  [/जी\s+हाँ|जी\s+हां/g, 'haan ji'],
  [/ठीक\s+है/g, 'theek hai'],
  [/कृपया/g, 'please'],
]

const HINDI_WORDS: Record<string, string> = {
  एक: 'ek',
  तीन: 'teen',
  चार: 'char',
  पांच: 'paanch',
  पाँच: 'paanch',
  छह: 'chhe',
  छः: 'chhe',
  सात: 'saat',
  आठ: 'aath',
  नौ: 'nau',
  दस: 'das',
  आधा: 'aadha',
  डेढ़: 'dedh',
  डेढ: 'dedh',
  अगला: 'agla',
  अगले: 'agle',
  अगली: 'agli',
  आगे: 'aage',
  पिछला: 'pichla',
  पिछले: 'pichle',
  पिछली: 'pichli',
  पीछे: 'peeche',
  पहला: 'pehla',
  पहली: 'pehli',
  पहले: 'pehle',
  आखिरी: 'aakhri',
  आखरी: 'aakhri',
  आखिर: 'aakhir',
  अंतिम: 'aakhri',
  दूसरा: 'doosra',
  दूसरी: 'doosri',
  दूसरे: 'doosre',
  तीसरा: 'teesra',
  तीसरी: 'teesri',
  तीसरे: 'teesre',
  चौथा: 'chautha',
  चौथी: 'chauthi',
  चौथे: 'chauthe',
  पांचवां: 'panchva',
  पाँचवां: 'panchva',
  पांचवी: 'panchvi',
  छठा: 'chhatha',
  छठी: 'chhathi',
  सातवां: 'saatva',
  आठवां: 'aathva',
  नौवां: 'nauva',
  दसवां: 'dasva',
  नंबर: 'number',
  नम्बर: 'number',
  आइटम: 'item',
  प्रोडक्ट: 'product',
  प्रोडक्ट्स: 'products',
  विकल्प: 'option',
  दिखाओ: 'dikhao',
  दिखाइए: 'dikhaiye',
  दिखा: 'dikha',
  बताओ: 'batao',
  बताइए: 'bataiye',
  बता: 'bata',
  चाहिए: 'chahiye',
  चाहिये: 'chahiye',
  मुझे: 'mujhe',
  ज़रा: 'jara',
  जरा: 'jara',
  शुरू: 'shuru',
  साफ: 'clear',
  साफ़: 'clear',
  क्लियर: 'clear',
  रीसेट: 'reset',
  नया: 'new',
  नई: 'new',
  खोज: 'search',
  सर्च: 'search',
  सब: 'sab',
  सारे: 'saare',
  सारी: 'sari',
  सबसे: 'sabse',
  सस्ता: 'sasta',
  सस्ते: 'saste',
  सस्ती: 'sasti',
  कीमत: 'price',
  दाम: 'daam',
  रेट: 'rate',
  भाव: 'rate',
  मूल्य: 'price',
  सीमा: 'limit',
  लिमिट: 'limit',
  प्राइस: 'price',
  हटाओ: 'hatao',
  हटा: 'hata',
  हटाना: 'hatao',
  निकालो: 'nikalo',
  निकाल: 'nikal',
  ब्रांड: 'brand',
  कंपनी: 'company',
  श्रेणी: 'category',
  कैटेगरी: 'category',
  प्रकार: 'type',
  साइज: 'size',
  साइज़: 'size',
  वजन: 'weight',
  मात्रा: 'quantity',
  विक्रेता: 'seller',
  दुकानदार: 'dukandar',
  दुकान: 'dukaan',
  कौन: 'kaun',
  कौनसा: 'kaunsa',
  कौनसी: 'kaunsi',
  कौनसे: 'kaunsa',
  बेचता: 'bechta',
  क्या: 'kya',
  कितना: 'kitna',
  कितने: 'kitne',
  कितनी: 'kitni',
  किसका: 'kiska',
  किसकी: 'kiski',
  इसका: 'iska',
  इसकी: 'iski',
  इसके: 'iske',
  का: 'ka',
  की: 'ki',
  के: 'ke',
  को: 'ko',
  में: 'mein',
  से: 'se',
  तक: 'tak',
  पर: 'par',
  प्रति: 'per',
  हर: 'per',
  है: 'hai',
  हैं: 'hain',
  हूं: 'hu',
  वाला: 'wala',
  वाली: 'wali',
  वाले: 'wale',
  वालो: 'walo',
  किलो: 'kg',
  किलोग्राम: 'kg',
  किग्रा: 'kg',
  कैलो: 'kg',
  ग्राम: 'g',
  ग्राम्स: 'g',
  लीटर: 'l',
  लिटर: 'l',
  लीटर्स: 'l',
  मिली: 'ml',
  मिलीलीटर: 'ml',
  रुपये: 'rupees',
  रुपए: 'rupees',
  रुपया: 'rupee',
  रु: 'rs',
  डालो: 'daal do',
  डाल: 'daal',
  जोड़ो: 'daal do',
  जोड़: 'daal',
  रखो: 'daal do',
  कार्ट: 'cart',
  बास्केट: 'basket',
  बैग: 'bag',
  ऑर्डर: 'order',
  चेकआउट: 'checkout',
  करो: 'karo',
  कर: 'kar',
  दो: 'do',
  दे: 'de',
  देदो: 'dedo',
  रद्द: 'cancel',
  कैंसल: 'cancel',
  मत: 'mat',
  नहीं: 'nahi',
  नही: 'nahi',
  ना: 'na',
  हाँ: 'haan',
  हां: 'haan',
  जी: 'ji',
  ठीक: 'theek',
  बिल्कुल: 'bilkul',
  ज़रूर: 'zaroor',
  जरूर: 'zaroor',
  और: 'and',
  या: 'or',
  यह: 'this',
  ये: 'this',
  वह: 'that',
  वो: 'that',
  दिखलाओ: 'dikhao',
  लाओ: 'lao',
}

function canonicalizeHindi(clean: string): string {
  if (!/[\u0900-\u097F]/.test(clean)) return clean
  let result = clean
  for (const [pattern, replacement] of HINDI_PHRASES) {
    result = result.replace(pattern, replacement)
  }
  result = result.replace(/[\u0900-\u097F]+/gu, (word) => HINDI_WORDS[word] ?? word)
  return result.replace(/\s+/g, ' ').trim()
}

/** Lowercase, collapse whitespace, strip punctuation (keeping decimal dots). */
export function normalizeCommand(text: string): string {
  let s = text.normalize('NFKC').toLowerCase().replace(/[’']/g, '')
  s = s.replace(/[०-९]/g, (digit) => String(DEVANAGARI_DIGITS.indexOf(digit)))
  s = s.replace(/,/g, '')
  s = s.replace(/\.(?!\d)/g, ' ').replace(/(?<!\d)\./g, ' ')
  s = s.replace(/[^\p{L}\p{M}\p{N}₹.\s]/gu, ' ')
  s = s.replace(/\s+/g, ' ').trim()
  return canonicalizeHindi(s)
}

function stripPoliteness(clean: string): string {
  return clean
    .replace(/^(?:please|plz)\s+/, '')
    .replace(/\s+(?:please|plz)$/, '')
    .trim()
}

function normalizeUnit(raw: string): string | null {
  const u = raw.toLowerCase()
  if (/^(?:kg|kgs|kilo|kilos|kilogram|kilograms)$/.test(u)) return 'kg'
  if (/^(?:g|gm|gms|gram|grams)$/.test(u)) return 'g'
  if (/^(?:l|ltr|ltrs|litre|litres|liter|liters)$/.test(u)) return 'l'
  if (/^(?:ml|millilitre|millilitres|milliliter|milliliters)$/.test(u)) return 'ml'
  return null
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0
  if (!a.length) return b.length
  if (!b.length) return a.length

  const previous = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i += 1) {
    let left = i
    let diagonal = i - 1
    for (let j = 1; j <= b.length; j += 1) {
      const up = previous[j]
      previous[j] = Math.min(
        previous[j] + 1,
        left + 1,
        diagonal + (a[i - 1] === b[j - 1] ? 0 : 1),
      )
      left = previous[j]
      diagonal = up
    }
    previous[0] = i
  }
  return previous[b.length]
}

function findBrandMatch(
  candidate: string,
  brands: string[],
): { brand: string; score: number } | null {
  const c = normalizeCommand(candidate)
  if (!c || c.length < 2) return null

  const candidateTokens = c.split(' ')
  let best: { brand: string; score: number } | null = null

  for (const brand of brands) {
    const b = normalizeCommand(brand)
    if (!b) continue
    const brandTokens = b.split(' ')
    let score: number | null = null

    if (c === b) {
      score = 0
    } else if (c.length >= 3 && b.startsWith(c)) {
      score = 1
    } else if (b.length >= 3 && c.startsWith(b)) {
      score = 2
    } else if (candidateTokens.length === 1 && brandTokens.includes(c)) {
      score = 1.5
    } else if (candidateTokens.every((tok) => brandTokens.includes(tok))) {
      score = 2.5
    } else {
      const firstToken = brandTokens[0]
      const threshold = Math.max(1, Math.min(2, Math.floor(firstToken.length / 4)))
      const fullDistance = levenshtein(c, b)
      const tokenDistance =
        candidateTokens.length === 1 ? levenshtein(c, firstToken) : Infinity

      if (fullDistance <= threshold) {
        score = 3 + fullDistance
      } else if (tokenDistance <= threshold) {
        score = 5 + tokenDistance
      }
    }

    if (score != null) {
      if (
        best === null ||
        score < best.score ||
        (score === best.score && brand.length < best.brand.length)
      ) {
        best = { brand, score }
      }
    }
  }

  return best
}

/** Match a spoken brand name against known DB brands (fuzzy, no invention). */
export function matchBrand(candidate: string, brands: string[]): string | null {
  return findBrandMatch(candidate, brands)?.brand ?? null
}

function findBrandInTokens(
  tokens: string[],
  brands: string[],
): { brand: string; start: number; length: number; score: number } | null {
  let best: {
    brand: string
    start: number
    length: number
    score: number
  } | null = null

  for (let start = 0; start < tokens.length; start += 1) {
    for (let length = 1; length <= 3 && start + length <= tokens.length; length += 1) {
      const phrase = tokens.slice(start, start + length).join(' ')
      if (phrase.length < 3) continue
      const match = findBrandMatch(phrase, brands)
      if (!match) continue
      if (
        best === null ||
        match.score < best.score ||
        (match.score === best.score && length < best.length)
      ) {
        best = {
          brand: match.brand,
          start,
          length,
          score: match.score,
        }
      }
    }
  }

  return best
}

export function parseConfirmation(text: string): boolean | null {
  const clean = stripPoliteness(normalizeCommand(text))
  if (YES_PHRASES.has(clean)) return true
  if (NO_PHRASES.has(clean)) return false
  return null
}

function parseNavigation(clean: string): Intent | null {
  // first
  if (
    /^(?:(?:go\s+)?(?:back\s+)?to\s+(?:the\s+)?|show\s+(?:me\s+)?(?:the\s+)?)?(?:first|pehla|pehle)(?:\s+(?:one|item|product|option|wala))?(?:\s+(?:dikhao|dikha\s+do|chahiye))?$/.test(
      clean,
    )
  ) {
    return { type: 'navigate', target: 'first' }
  }

  // last
  if (
    /^(?:(?:go\s+)?to\s+(?:the\s+)?|show\s+(?:me\s+)?(?:the\s+)?)?(?:last|aakhri|akhri)(?:\s+(?:one|item|product|option|wala))?(?:\s+(?:dikhao|dikha\s+do|chahiye))?$/.test(
      clean,
    )
  ) {
    return { type: 'navigate', target: 'last' }
  }

  // next
  if (
    /^(?:(?:show|give|go\s+to)\s+(?:me\s+)?(?:the\s+)?)?(?:next|agla|agle|agley|agli|aage\s+wala)(?:\s+(?:one|item|product|option|wala))?(?:\s+(?:dikhao|dikha\s+do|chahiye))?$/.test(
      clean,
    )
  ) {
    return { type: 'navigate', target: 'next' }
  }

  // previous / back
  if (
    clean === 'go back' ||
    /^(?:(?:show|give)\s+(?:me\s+)?(?:the\s+)?|go\s+(?:back\s+)?to\s+(?:the\s+)?)?(?:previous|prev|back|pichla|pichhla|pichle|pichhle|peeche\s+wala)(?:\s+(?:one|item|product|option|wala))?(?:\s+(?:dikhao|dikha\s+do|chahiye))?$/.test(
      clean,
    )
  ) {
    return { type: 'navigate', target: 'prev' }
  }

  // "third one", "number 3", "item 3", "3rd one", "teesra dikhao"
  let core = clean
    .replace(
      /^(?:(?:show|give|select|choose|pick|go\s+to)\s+(?:me\s+)?(?:the\s+)?|(?:item|product|option|number|no)\s+)/,
      '',
    )
    .replace(/\s+(?:dikhao|dikha\s+do|chahiye)$/, '')
    .replace(/\s+(?:one|item|product|option|wala)$/, '')
    .trim()

  if (core in ORDINAL_WORDS) {
    return { type: 'navigate', target: ORDINAL_WORDS[core] }
  }

  const numeric = core.match(/^(\d{1,2})(?:st|nd|rd|th)?$/)
  if (numeric) {
    const n = Number(numeric[1])
    if (n >= 1 && n <= 50) return { type: 'navigate', target: n - 1 }
  }

  return null
}

function parseReset(clean: string): Intent | null {
  const core = clean.replace(/\s+(?:karo|kro|kar\s+do)$/, '').trim()
  if (
    /^(?:start\s+over|start\s+again|start\s+fresh|new\s+search|reset(?:\s+(?:everything|all|search|filters?))?|(?:sab\s+)?clear(?:\s+(?:the\s+)?(?:all\s+)?(?:filters?|search|results?|everything|all))?|shuru\s+se|sab\s+(?:clear|reset))$/.test(
      core,
    )
  ) {
    return { type: 'reset' }
  }
  return null
}

function parseAsk(clean: string): Intent | null {
  const unit = '(?:kg|kgs?|kilo|kilos?|grams?|g|gm|litres?|liters?|l|ml)'

  // seller
  if (
    /\b(?:seller|vendor|dukandar|dukaan|dukan)\b/.test(clean) ||
    /\b(?:who\s+sells|which\s+(?:shop|store)|kaun\s+bechta)\b/.test(clean)
  ) {
    return { type: 'ask', topic: 'seller' }
  }

  // price per kg / litre
  if (
    new RegExp(
      `\\b(?:price|rate|cost|daam|keemat|mrp|kitna|kitne)\\b.*\\b(?:per|a|prati)\\s*${unit}\\b`,
    ).test(clean) ||
    new RegExp(`\\b(?:per|prati)\\s*${unit}\\s*(?:price|rate|daam|kitna|kitne)\\b`).test(
      clean,
    ) ||
    new RegExp(`\\b(?:price|rate|daam|keemat|mrp)\\s*(?:per|a)\\s*${unit}\\b`).test(
      clean,
    )
  ) {
    return { type: 'ask', topic: 'price_per_unit' }
  }

  // brand
  if (
    /\b(?:which|what|whats|what\s+is|kaunsa|kaunsi|kis)\s+(?:the\s+)?(?:brand|company)\b/.test(
      clean,
    ) ||
    /\b(?:brand|company)\s+(?:kya|name|batao|of\s+(?:it|this|that))\b/.test(clean) ||
    /^(?:brand|company)$/.test(clean) ||
    /\b(?:iska|iski|iske)\s+(?:brand|company)\b/.test(clean)
  ) {
    return { type: 'ask', topic: 'brand' }
  }

  // category
  if (
    /\b(?:which|what|whats|what\s+is|kaunsa|kaunsi|kis)\s+(?:the\s+)?(?:category|type)\b/.test(
      clean,
    ) ||
    /\b(?:category|type)\s+(?:kya|name|batao)\b/.test(clean) ||
    /^category$/.test(clean) ||
    /\b(?:iska|iski|iske)\s+category\b/.test(clean)
  ) {
    return { type: 'ask', topic: 'category' }
  }

  // pack size / quantity
  if (
    /\b(?:pack\s*size|packsize|quantity)\b/.test(clean) ||
    /\b(?:which|what|whats|what\s+is|kaunsa|kaunsi|kis)\s+(?:the\s+)?(?:size|weight)\b/.test(
      clean,
    ) ||
    /\b(?:iska|iski|iske)\s+(?:size|weight|quantity)\b/.test(clean) ||
    /\b(?:size|weight|quantity)\s+(?:kya|kya\s+hai|batao)\b/.test(clean)
  ) {
    return { type: 'ask', topic: 'pack_size' }
  }

  // price
  if (
    /^(?:whats|what\s+is)\s+(?:the\s+)?(?:price|rate|cost|mrp)\b(?:\s+(?:of\s+(?:it|this|that|this\s+one)|for\s+(?:it|this|that)))?$/.test(
      clean,
    ) ||
    /^(?:the\s+)?(?:price|rate|cost|mrp)$/.test(clean) ||
    /\b(?:iska|iski|iske)\s+(?:price|rate|cost|mrp|daam|keemat)\b/.test(clean) ||
    /\b(?:price|rate|mrp|daam|keemat)\s+(?:kya|kya\s+hai|batao|bata\s+do)\b/.test(clean) ||
    /^(?:kitne\s+(?:ka|ki)\s*(?:hai|h|he)?|kitna\s+(?:daam|rate|price)\s*(?:hai|h|he)?|how\s+much(?:\s+is\s+it|\s+does\s+it\s+cost)?)$/.test(
      clean,
    ) ||
    /\bhow\s+much\s+(?:is\s+it|does\s+it\s+cost)\b/.test(clean)
  ) {
    return { type: 'ask', topic: 'price' }
  }

  return null
}

function parseAction(clean: string): Intent | null {
  if (
    /\b(?:add|put|daal|dal|dalo)\b.*\b(?:cart|basket|bag)\b/.test(clean) ||
    /\bcart\s+(?:me|mein)\b/.test(clean)
  ) {
    return { type: 'action', action: 'add_to_cart' }
  }
  if (
    /\b(?:place|confirm|complete|submit)\s+(?:the\s+|my\s+)?order\b/.test(clean) ||
    /\border\s+(?:kar\s+do|karo|kardo|de\s+do|dedo)\b/.test(clean) ||
    /^(?:order|checkout|check\s+out)$/.test(clean)
  ) {
    return { type: 'action', action: 'place_order' }
  }
  return null
}

function parseRefine(
  clean: string,
  context: CommandContext,
): { patch: Partial<Filters>; sort?: SortMode } | null {
  let remaining = clean
  const patch: Partial<Filters> = {}
  let sort: SortMode | undefined
  let matched = false

  function consume(
    pattern: RegExp,
    onMatch?: (match: RegExpMatchArray) => void,
  ): boolean {
    const match = remaining.match(pattern)
    if (!match) return false
    onMatch?.(match)
    remaining = remaining.replace(pattern, ' ')
    matched = true
    return true
  }

  // Remove/clear price limits
  const removedLimit =
    consume(
      /\b(?:remove|clear|delete|reset|drop)\s+(?:(?:the|my|all)\s+)?(?:price\s+)?limits?\b/,
    ) ||
    consume(
      /\b(?:price\s+)?limits?\s+(?:ko\s+)?(?:remove|clear|delete|reset|drop|hatao|hata\s+do|hata|nikalo|nikal\s+do|nikal)(?:\s+karo|\s+kro|\s+kar\s+do)?\b/,
    )
  if (removedLimit) {
    patch.min_price = null
    patch.max_price = null
  }

  // Cheaper / cheapest / sort by price
  if (
    consume(
      /\b(?:cheaper|cheapest|cheap)(?:\s+(?:ones?|first))?\b|\b(?:sasta|sasti|saste|sabse\s+sasta|sabse\s+sasti)\b|\b(?:sort\s+by\s+price|price\s+low\s+to\s+high|low\s+to\s+high|lowest\s+price(?:\s+first)?)\b/,
    )
  ) {
    sort = 'price_asc'
  }

  // Pack size + unit: "10 kg", "500 g", "1 litre", "ek kilo", "do kg"
  const packPattern = new RegExp(
    `(?<![\\p{L}\\d.])(?:(\\d+(?:\\.\\d+)?)|(${WORD_NUMBER_PATTERN}))\\s*(kgs?|kilos?|kilograms?|grams?|gms?|g|ml|millilitres?|milliliters?|litres?|liters?|ltrs?|l)\\b`,
    'iu',
  )
  consume(packPattern, (m) => {
    const size = m[1]
      ? Number(m[1])
      : WORD_NUMBERS[(m[2] ?? '').toLowerCase()]
    const unit = normalizeUnit(m[3])
    if (size != null && size > 0 && unit) {
      patch.pack_size = size
      patch.unit = unit
    }
  })
  // If the leading "ek" was clipped and only "... kilo wala" was heard,
  // treat a bare kg/litre phrase as a one-unit pack.
  if (patch.pack_size == null) {
    consume(
      /\b(kgs?|kilos?|kilograms?|litres?|liters?|ltrs?)\b/,
      (m) => {
        const unit = normalizeUnit(m[1])
        if (unit) {
          patch.pack_size = 1
          patch.unit = unit
        }
      },
    )
  }

  // Price under / max
  consume(
    /\b(?:under|below|less\s+than|lesser\s+than|upto|up\s+to|within|max(?:imum)?(?:\s+price)?(?:\s+of)?|budget(?:\s+of)?)\s*(?:₹|rs|inr|rupees?|rupaye?)?\s*(\d+(?:\.\d+)?)(?![\d.])\s*(?:₹|rs|inr|rupees?|rupaye?)?/,
    (m) => {
      patch.max_price = Number(m[1])
    },
  )
  consume(
    /(\d+(?:\.\d+)?)(?![\d.])\s*(?:rupees?|rupaye?|rs|inr)?\s*(?:or\s+less|and\s+under|ke\s+andar|ke\s+ander|ke\s+under|se\s+kam|se\s+neeche|se\s+niche|se\s+ander|tak)\b/,
    (m) => {
      patch.max_price = Number(m[1])
    },
  )

  // Price above / min
  consume(
    /\b(?:above|over|more\s+than|greater\s+than|min(?:imum)?(?:\s+price)?(?:\s+of)?)\s*(?:₹|rs|inr|rupees?|rupaye?)?\s*(\d+(?:\.\d+)?)(?![\d.])\s*(?:₹|rs|inr|rupees?|rupaye?)?/,
    (m) => {
      patch.min_price = Number(m[1])
    },
  )
  consume(
    /(\d+(?:\.\d+)?)(?![\d.])\s*(?:rupees?|rupaye?|rs|inr)?\s*(?:or\s+more|and\s+above|ke\s+upar|se\s+zyada|se\s+jada|se\s+upar)\b/,
    (m) => {
      patch.min_price = Number(m[1])
    },
  )

  // Brand: "Annapurna wala" / "brand Annapurna"
  const brands = context.brands ?? []
  const brandTrigger =
    /\b(?:wala|wali|wale|walo|brand)\b/.test(clean) || context.hasSearch === true
  if (brands.length > 0 && brandTrigger) {
    const tokens = remaining.split(/\s+/).filter(Boolean)
    const match = findBrandInTokens(tokens, brands)
    if (match) {
      patch.brand = match.brand
      matched = true
      tokens.splice(match.start, match.length)
      remaining = tokens.join(' ')
    }
  }

  const leftover = remaining
    .split(/\s+/)
    .filter(Boolean)
    .filter((token) => !FILLER_WORDS.has(token))

  if (!matched || leftover.length > 0) return null
  if (Object.keys(patch).length === 0 && !sort) return null
  return { patch, sort }
}

/**
 * Classify a voice transcript. Text typed in the search box must never go
 * through this function — it always performs a normal product search.
 */
export function parseCommand(
  transcript: string,
  context: CommandContext = {},
): Intent {
  const raw = transcript.trim()
  if (!raw) return { type: 'unknown', empty: true }

  const clean = stripPoliteness(normalizeCommand(raw))
  if (!clean) return { type: 'unknown' }

  // 1. Pending confirmation takes priority over everything.
  if (context.pendingConfirmation) {
    return { type: 'confirm', accepted: parseConfirmation(raw) }
  }

  // 2. Navigation
  const navigation = parseNavigation(clean)
  if (navigation) return navigation

  // 3. Reset
  const reset = parseReset(clean)
  if (reset) return reset

  // 4. Questions about the focused product
  const ask = parseAsk(clean)
  if (ask) return ask

  // 5. Refinements
  const refine = parseRefine(clean, context)
  if (refine) return { type: 'refine', ...refine }

  // 6. Future cart/order actions (confirmation is required before acting)
  const action = parseAction(clean)
  if (action) return action

  // 7. Anything else is a normal product search through the existing pipeline.
  return { type: 'search', query: raw }
}
