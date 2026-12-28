import type { Product } from '../types'
import { formatMoney, formatSize } from '../utils/products'

interface FocusedProductPanelProps {
  product: Product
  rank: number
  total: number
}

/** Accessible live region announcing the currently focused product. */
export function FocusedProductPanel({
  product,
  rank,
  total,
}: FocusedProductPanelProps) {
  const size = formatSize(product)
  const price =
    product.ppu != null
      ? `${formatMoney(product.ppu)} per ${product.ppu_label}`
      : `${formatMoney(product.mrp)} per pack`
  return (
    <p className="sr-only" aria-live="polite">
      Showing #{rank} of {total}: {product.brand ? `${product.brand} ` : ''}
      {product.product_name}
      {size ? `, ${size}` : ''}, {price}
    </p>
  )
}
