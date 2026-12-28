import type { Product } from '../types'
import { formatMoney, formatSize } from '../utils/products'
import type { AskTopic } from './commands'
import type { Replies } from './responses'

/** Product label used in spoken/visible voice feedback. */
export function productLabel(product: Product): string {
  const size = formatSize(product)
  return size ? `${product.product_name}, ${size}` : product.product_name
}

/**
 * Resolve a navigation command to an index in the current result list.
 * Returns null when an explicit item number is out of range.
 */
export function navigationIndex(
  count: number,
  focus: number,
  target: 'next' | 'prev' | 'first' | 'last' | number,
): number | null {
  if (count <= 0) return null
  const current = Math.min(Math.max(focus, 0), count - 1)

  if (target === 'next') return Math.min(current + 1, count - 1)
  if (target === 'prev') return Math.max(current - 1, 0)
  if (target === 'first') return 0
  if (target === 'last') return count - 1
  if (target >= 0 && target < count) return target
  return null
}

/** Answer a product question using stored DB fields only (never invents data). */
export function answerProductQuestion(
  product: Product,
  topic: AskTopic,
  replies: Replies,
): string {
  switch (topic) {
    case 'seller':
      return replies.answerSeller
    case 'price':
      return replies.answerPrice(formatMoney(product.mrp))
    case 'price_per_unit':
      if (product.ppu != null && product.ppu_label != null) {
        return replies.answerPricePerUnit(
          formatMoney(product.ppu),
          product.ppu_label,
        )
      }
      return replies.answerNoPricePerUnit(formatMoney(product.mrp))
    case 'brand':
      return replies.answerBrand(product.brand ?? replies.notAvailable)
    case 'category':
      return replies.answerCategory(product.category ?? replies.notAvailable)
    case 'pack_size': {
      const size = formatSize(product)
      return replies.answerPackSize(size || replies.notAvailable)
    }
  }
}
