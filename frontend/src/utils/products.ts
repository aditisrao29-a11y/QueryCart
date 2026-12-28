import type { ApiProduct, Product, SortMode } from '../types'

/**
 * Return [price per kg/litre, label], or null when it doesn't apply.
 */
export function perUnit(
  price: number,
  size: number | null,
  unit: string | null,
): { ppu: number; label: string } | null {
  const u = (unit ?? '').trim().toLowerCase()
  if (!size) return null
  if (u === 'kg') return { ppu: price / size, label: 'kg' }
  if (['g', 'gm', 'gram', 'grams'].includes(u)) {
    return { ppu: price / (size / 1000), label: 'kg' }
  }
  if (['l', 'litre', 'liter', 'litres', 'liters'].includes(u)) {
    return { ppu: price / size, label: 'litre' }
  }
  if (u === 'ml') return { ppu: price / (size / 1000), label: 'litre' }
  return null
}

/** Normalise an API product into a display-ready Product. */
export function normaliseProduct(row: ApiProduct): Product {
  const mrp = Number(row.mrp)
  const packSize = row.pack_size != null ? Number(row.pack_size) : null
  const unit = perUnit(mrp, packSize, row.unit)
  const distance = Number(row.distance)
  const match = Math.min(1, Math.max(0, 1 - distance))
  return {
    ...row,
    mrp,
    pack_size: packSize,
    ppu: unit ? unit.ppu : null,
    ppu_label: unit ? unit.label : null,
    match,
  }
}

/** Format a number as Indian rupees (INR) with two decimal places. */
export function formatMoney(value: number): string {
  return `₹${value.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
}

/** Match Python's f"{value:g}" for pack sizes. */
export function formatQuantity(value: number): string {
  return Number(value.toPrecision(6)).toString()
}

export function formatPercent(match: number): string {
  return `${Math.round(match * 100)}%`
}

export function formatSize(p: Pick<Product, 'pack_size' | 'unit'>): string {
  if (p.pack_size == null) return ''
  return `${formatQuantity(p.pack_size)} ${p.unit ?? ''}`.trim()
}

/** "cheaper ones" sorts by price per kg/litre, falling back to MRP. */
export function sortProducts(products: Product[], mode: SortMode): Product[] {
  if (mode !== 'price_asc') return products
  return [...products].sort((a, b) => {
    const pa = a.ppu ?? a.mrp
    const pb = b.ppu ?? b.mrp
    return pa - pb || a.mrp - b.mrp || a.product_name.localeCompare(b.product_name)
  })
}
