import type { Product } from '../types'
import {
  formatMoney,
  formatPercent,
  formatSize,
} from '../utils/products'

interface ProductCardProps {
  product: Product
  rank: number
  total: number
  focused: boolean
  onSelect: () => void
}

export function ProductCard({
  product,
  rank,
  total,
  focused,
  onSelect,
}: ProductCardProps) {
  const size = formatSize(product)
  const headlineValue =
    product.ppu != null ? formatMoney(product.ppu) : formatMoney(product.mrp)
  const headlineLabel =
    product.ppu != null ? `per ${product.ppu_label}` : 'per pack'
  const packLine =
    product.ppu != null ? `${formatMoney(product.mrp)} per pack` : '\u00a0'
  const tag = focused
    ? rank === 1
      ? 'Best match'
      : `#${rank} of ${total}`
    : `#${rank}`

  return (
    <button
      type="button"
      className={`qc-card${focused ? ' qc-focus' : ''}`}
      aria-pressed={focused}
      onClick={onSelect}
    >
      <span className="qc-left">
        <span className="qc-brand">
          <span className="qc-rank">{tag}</span>
          {product.brand ?? ''}
        </span>
        <span className="qc-name">{product.product_name}</span>
        <span className="qc-meta">
          <span className="qc-chip">{product.category ?? ''}</span>
          <span className="qc-size">{size}</span>
        </span>
      </span>
      <span className="qc-right">
        <span className="qc-ppu">
          {headlineValue} <span>{headlineLabel}</span>
        </span>
        <span className="qc-pack">{packLine}</span>
        <span className="qc-match">{formatPercent(product.match)} match</span>
      </span>
    </button>
  )
}
