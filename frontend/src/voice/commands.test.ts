import { describe, expect, it } from 'vitest'
import {
  matchBrand,
  parseCommand,
  parseConfirmation,
} from './commands'
import {
  answerProductQuestion,
  navigationIndex,
  productLabel,
} from './engine'
import {
  describeRefinement,
  detectLanguage,
  getReplies,
} from './responses'
import type { Product } from '../types'
import { normaliseProduct, perUnit, sortProducts } from '../utils/products'

const BRANDS = [
  'Annapurna Demo',
  'Desi Sample',
  'GreenLeaf Mock',
  'Sagar Dummy',
  'Shakti Test',
]

function product(overrides: Partial<Product> = {}): Product {
  return {
    id: 1,
    product_name: 'Shakti Test Moong Dal',
    brand: 'Shakti Test',
    category: 'Dal',
    pack_size: 10,
    unit: 'kg',
    mrp: 900,
    distance: 0.1,
    ppu: 90,
    ppu_label: 'kg',
    match: 0.9,
    ...overrides,
  }
}

describe('parseCommand: navigation', () => {
  it('recognises English navigation', () => {
    expect(parseCommand('next')).toEqual({ type: 'navigate', target: 'next' })
    expect(parseCommand('show me the next one please')).toEqual({
      type: 'navigate',
      target: 'next',
    })
    expect(parseCommand('previous')).toEqual({ type: 'navigate', target: 'prev' })
    expect(parseCommand('go back to the first')).toEqual({
      type: 'navigate',
      target: 'first',
    })
    expect(parseCommand('last one')).toEqual({ type: 'navigate', target: 'last' })
    expect(parseCommand('third one')).toEqual({
      type: 'navigate',
      target: 2,
    })
    expect(parseCommand('number 3')).toEqual({
      type: 'navigate',
      target: 2,
    })
  })

  it('recognises Hinglish navigation', () => {
    expect(parseCommand('agla dikhao')).toEqual({
      type: 'navigate',
      target: 'next',
    })
    expect(parseCommand('pichla')).toEqual({ type: 'navigate', target: 'prev' })
    expect(parseCommand('teesra dikhao')).toEqual({
      type: 'navigate',
      target: 2,
    })
    expect(parseCommand('pehla wala dikhao')).toEqual({
      type: 'navigate',
      target: 'first',
    })
  })
})

describe('parseCommand: reset and questions', () => {
  it('recognises reset phrases', () => {
    expect(parseCommand('start over')).toEqual({ type: 'reset' })
    expect(parseCommand('start over please')).toEqual({ type: 'reset' })
    expect(parseCommand('clear filters')).toEqual({ type: 'reset' })
    expect(parseCommand('shuru se')).toEqual({ type: 'reset' })
    expect(parseCommand('sab clear karo')).toEqual({ type: 'reset' })
  })

  it('recognises product questions', () => {
    expect(parseCommand("what's the price?")).toEqual({
      type: 'ask',
      topic: 'price',
    })
    expect(parseCommand("what's the price per kg?")).toEqual({
      type: 'ask',
      topic: 'price_per_unit',
    })
    expect(parseCommand('kitne ka hai')).toEqual({
      type: 'ask',
      topic: 'price',
    })
    expect(parseCommand('which brand?')).toEqual({
      type: 'ask',
      topic: 'brand',
    })
    expect(parseCommand('what is the pack size?')).toEqual({
      type: 'ask',
      topic: 'pack_size',
    })
    expect(parseCommand('who sells this?')).toEqual({
      type: 'ask',
      topic: 'seller',
    })
    expect(parseCommand('seller')).toEqual({ type: 'ask', topic: 'seller' })
  })
})

describe('parseCommand: refinements', () => {
  it('extracts pack size and unit', () => {
    expect(parseCommand('10 kg wala')).toEqual({
      type: 'refine',
      patch: { pack_size: 10, unit: 'kg' },
      sort: undefined,
    })
    expect(parseCommand('1 litre wala')).toEqual({
      type: 'refine',
      patch: { pack_size: 1, unit: 'l' },
      sort: undefined,
    })
    expect(parseCommand('ek kilo wala')).toEqual({
      type: 'refine',
      patch: { pack_size: 1, unit: 'kg' },
      sort: undefined,
    })
    expect(parseCommand('do kilo wala')).toEqual({
      type: 'refine',
      patch: { pack_size: 2, unit: 'kg' },
      sort: undefined,
    })
    expect(parseCommand('dedh litre')).toEqual({
      type: 'refine',
      patch: { pack_size: 1.5, unit: 'l' },
      sort: undefined,
    })
    expect(parseCommand('E kilo wala')).toEqual({
      type: 'refine',
      patch: { pack_size: 1, unit: 'kg' },
      sort: undefined,
    })
    expect(parseCommand('kilo wala')).toEqual({
      type: 'refine',
      patch: { pack_size: 1, unit: 'kg' },
      sort: undefined,
    })
    expect(parseCommand('litre wala')).toEqual({
      type: 'refine',
      patch: { pack_size: 1, unit: 'l' },
      sort: undefined,
    })
    expect(parseCommand('एक किलो वाला')).toEqual({
      type: 'refine',
      patch: { pack_size: 1, unit: 'kg' },
      sort: undefined,
    })
    expect(parseCommand('दो किलो')).toEqual({
      type: 'refine',
      patch: { pack_size: 2, unit: 'kg' },
      sort: undefined,
    })
  })

  it('does not treat filler "do" as a pack-size number without a unit', () => {
    expect(parseCommand('order kar do')).toEqual({
      type: 'action',
      action: 'place_order',
    })
  })

  it('matches spoken brands against known DB brands only', () => {
    expect(
      parseCommand('Annapurna wala', { brands: BRANDS }),
    ).toEqual({
      type: 'refine',
      patch: { brand: 'Annapurna Demo' },
      sort: undefined,
    })
    expect(matchBrand('annapurna', BRANDS)).toBe('Annapurna Demo')
    expect(matchBrand('totally-unknown-brand', BRANDS)).toBeNull()
  })

  it('extracts price limits and removal', () => {
    expect(parseCommand('under 700')).toEqual({
      type: 'refine',
      patch: { max_price: 700 },
      sort: undefined,
    })
    expect(parseCommand('100 se kam')).toEqual({
      type: 'refine',
      patch: { max_price: 100 },
      sort: undefined,
    })
    expect(parseCommand('above 200')).toEqual({
      type: 'refine',
      patch: { min_price: 200 },
      sort: undefined,
    })
    expect(parseCommand('remove the price limit')).toEqual({
      type: 'refine',
      patch: { min_price: null, max_price: null },
      sort: undefined,
    })
    expect(parseCommand('price limit hatao')).toEqual({
      type: 'refine',
      patch: { min_price: null, max_price: null },
      sort: undefined,
    })
  })

  it('treats "cheaper ones" as a local sort refinement', () => {
    expect(parseCommand('cheaper ones')).toEqual({
      type: 'refine',
      patch: {},
      sort: 'price_asc',
    })
    expect(parseCommand('sabse sasta')).toEqual({
      type: 'refine',
      patch: {},
      sort: 'price_asc',
    })
  })

  it('combines brand, pack size, price and sort', () => {
    expect(
      parseCommand('Annapurna wala 10 kg under 200 cheaper ones', {
        brands: BRANDS,
      }),
    ).toEqual({
      type: 'refine',
      patch: {
        brand: 'Annapurna Demo',
        pack_size: 10,
        unit: 'kg',
        max_price: 200,
      },
      sort: 'price_asc',
    })
  })
})

describe('parseCommand: search fallback, actions, confirmation', () => {
  it('keeps product searches containing a unit as normal search queries', () => {
    expect(parseCommand('toor dal kilo')).toEqual({
      type: 'search',
      query: 'toor dal kilo',
    })
    expect(parseCommand('besan ka atta dikhao')).toEqual({
      type: 'search',
      query: 'besan ka atta dikhao',
    })
  })

  it('sends ordinary product phrases to search unchanged', () => {
    expect(parseCommand('10 kg toor dal under 900')).toEqual({
      type: 'search',
      query: '10 kg toor dal under 900',
    })
    expect(parseCommand('next door mat')).toEqual({
      type: 'search',
      query: 'next door mat',
    })
  })

  it('handles empty input gracefully', () => {
    expect(parseCommand('   ')).toEqual({ type: 'unknown', empty: true })
    expect(parseCommand('???')).toEqual({ type: 'unknown' })
  })

  it('scaffolds cart and order actions pending confirmation', () => {
    expect(parseCommand('add it to cart')).toEqual({
      type: 'action',
      action: 'add_to_cart',
    })
    expect(parseCommand('place order')).toEqual({
      type: 'action',
      action: 'place_order',
    })
  })

  it('gives a pending confirmation priority over all other intents', () => {
    const context = {
      pendingConfirmation: { action: 'add_to_cart', prompt: 'Add it?' },
    }
    expect(parseCommand('yes', context)).toEqual({
      type: 'confirm',
      accepted: true,
    })
    expect(parseCommand('haan ji', context)).toEqual({
      type: 'confirm',
      accepted: true,
    })
    expect(parseCommand('no', context)).toEqual({
      type: 'confirm',
      accepted: false,
    })
    expect(parseCommand('nahi', context)).toEqual({
      type: 'confirm',
      accepted: false,
    })
    expect(parseCommand('next', context)).toEqual({
      type: 'confirm',
      accepted: null,
    })
    expect(parseCommand('maybe', context)).toEqual({
      type: 'confirm',
      accepted: null,
    })
  })

  it('parses explicit yes/no phrases', () => {
    expect(parseConfirmation('yes please')).toBe(true)
    expect(parseConfirmation('cancel it')).toBe(false)
    expect(parseConfirmation('yes, please')).toBe(true)
    expect(parseConfirmation('sure thing')).toBeNull()
  })
})

describe('per-unit pricing, sorting and navigation', () => {
  it('computes price per kg/litre and falls back for unsupported packs', () => {
    expect(perUnit(100, 2, 'kg')).toEqual({ ppu: 50, label: 'kg' })
    expect(perUnit(60, 500, 'g')).toEqual({ ppu: 120, label: 'kg' })
    expect(perUnit(80, 2, 'l')).toEqual({ ppu: 40, label: 'litre' })
    expect(perUnit(50, 250, 'ml')).toEqual({ ppu: 200, label: 'litre' })
    expect(perUnit(100, 5, 'pack')).toBeNull()
    expect(perUnit(100, null, 'kg')).toBeNull()
  })

  it('normalises API rows and applies match score', () => {
    const normalised = normaliseProduct({
      id: 2,
      product_name: 'Test Atta',
      brand: 'Shakti Test',
      category: 'Atta',
      pack_size: 5,
      unit: 'kg',
      mrp: 250,
      distance: 0.25,
    })
    expect(normalised.ppu).toBe(50)
    expect(normalised.ppu_label).toBe('kg')
    expect(normalised.match).toBe(0.75)
  })

  it('sorts cheapest ones by per-unit price first, falling back to MRP', () => {
    const bulk = product({ id: 1, product_name: 'Bulk', mrp: 900, ppu: 90 })
    const small = product({
      id: 2,
      product_name: 'Small',
      mrp: 100,
      ppu: 100,
      pack_size: 1,
      ppu_label: 'kg',
    })
    const pack = product({
      id: 3,
      product_name: 'Pack',
      mrp: 50,
      ppu: null,
      ppu_label: null,
      pack_size: 1,
      unit: 'pack',
    })
    const sorted = sortProducts([bulk, small, pack], 'price_asc')
    expect(sorted.map((p) => p.product_name)).toEqual([
      'Pack',
      'Bulk',
      'Small',
    ])
    expect(sortProducts([bulk, small], 'relevance')).toEqual([bulk, small])
  })

  it('navigates result indices locally and clamps boundaries', () => {
    expect(navigationIndex(3, 0, 'next')).toBe(1)
    expect(navigationIndex(3, 2, 'next')).toBe(2)
    expect(navigationIndex(3, 0, 'prev')).toBe(0)
    expect(navigationIndex(3, 1, 'last')).toBe(2)
    expect(navigationIndex(3, 2, 'first')).toBe(0)
    expect(navigationIndex(3, 0, 2)).toBe(2)
    expect(navigationIndex(3, 0, 3)).toBeNull()
    expect(navigationIndex(0, 0, 'next')).toBeNull()
  })
})

describe('product answers and language templates', () => {
  const replies = getReplies('en')

  it('answers only from product fields and never invents seller data', () => {
    const p = product()
    expect(productLabel(p)).toBe('Shakti Test Moong Dal, 10 kg')
    expect(answerProductQuestion(p, 'price', replies)).toBe('Price: ₹900.00.')
    expect(answerProductQuestion(p, 'price_per_unit', replies)).toBe(
      '₹90.00 per kg.',
    )
    expect(answerProductQuestion(p, 'brand', replies)).toBe(
      'Brand: Shakti Test.',
    )
    expect(answerProductQuestion(p, 'category', replies)).toBe(
      'Category: Dal.',
    )
    expect(answerProductQuestion(p, 'pack_size', replies)).toBe(
      'Pack size: 10 kg.',
    )
    expect(answerProductQuestion(p, 'seller', replies)).toBe(
      "Seller information isn't available yet.",
    )
  })

  it('falls back gracefully when pack price-per-unit is unavailable', () => {
    const pack = product({
      pack_size: 5,
      unit: 'pack',
      mrp: 936,
      ppu: null,
      ppu_label: null,
    })
    expect(answerProductQuestion(pack, 'price_per_unit', replies)).toBe(
      "Price per unit isn't available for this pack. Pack price: ₹936.00.",
    )
    expect(
      answerProductQuestion(
        product({ brand: null, category: null, pack_size: null }),
        'brand',
        replies,
      ),
    ).toBe('Brand: not specified.')
  })

  it('describes refinements in the reply language', () => {
    expect(
      describeRefinement(
        { pack_size: 10, unit: 'kg' },
        undefined,
        'en',
      ),
    ).toBe('Pack size: 10 kg')
    expect(
      describeRefinement({}, 'price_asc', 'hinglish'),
    ).toBe('sabse saste pehle')
    expect(
      describeRefinement(
        { max_price: null, min_price: null },
        undefined,
        'hi',
      ),
    ).toBe('प्राइस लिमिट हटा दी')
  })

  it('detects reply language from script and Hinglish words', () => {
    expect(detectLanguage('next')).toBe('en')
    expect(detectLanguage('teesra dikhao')).toBe('hinglish')
    expect(detectLanguage('शुरू से')).toBe('hi')
    expect(detectLanguage('next', 'hi')).toBe('hi')
  })
})
