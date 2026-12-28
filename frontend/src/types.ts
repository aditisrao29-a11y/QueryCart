export interface Filters {
  semantic_query: string
  category: string | null
  brand: string | null
  min_price: number | null
  max_price: number | null
  pack_size: number | null
  unit: string | null
}

export interface ApiProduct {
  id: number | string
  product_name: string
  brand: string | null
  category: string | null
  pack_size: number | null
  unit: string | null
  mrp: number
  distance: number
}

export interface Product extends ApiProduct {
  ppu: number | null
  ppu_label: string | null
  match: number
}

export interface Suggestion {
  label: string
  type: 'product' | 'brand' | 'category'
}

export interface SearchResponse {
  filters: Filters
  results: ApiProduct[]
  relaxations?: string[]
  relaxed?: boolean
}

export type SortMode = 'relevance' | 'price_asc'

export interface CategoryMeta {
  id: number | string
  name: string
}

export interface MetaResponse {
  brands: string[]
  categories: CategoryMeta[]
}

export interface RefineRequest {
  filters: Filters
  patch: Partial<Filters>
}
