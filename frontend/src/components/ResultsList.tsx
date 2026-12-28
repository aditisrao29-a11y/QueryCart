import { useEffect, useRef, type KeyboardEvent } from 'react'
import type { Product } from '../types'
import { ProductCard } from './ProductCard'

interface ResultsListProps {
  results: Product[]
  focus: number
  onFocusChange: (index: number) => void
}

export function ResultsList({ results, focus, onFocusChange }: ResultsListProps) {
  const resultsRef = useRef<HTMLDivElement>(null)

  // Keep the voice/keyboard-focused card visible in long result lists.
  useEffect(() => {
    const container = resultsRef.current
    if (!container) return
    const card = container.querySelectorAll<HTMLButtonElement>('.qc-card')[focus]
    if (card && typeof card.scrollIntoView === 'function') {
      card.scrollIntoView({ block: 'nearest' })
    }
  }, [focus, results])

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (results.length === 0) return
    const container = resultsRef.current
    if (!container) return
    const cards = Array.from(
      container.querySelectorAll<HTMLButtonElement>('.qc-card'),
    )
    const current = cards.indexOf(document.activeElement as HTMLButtonElement)
    if (current < 0) return

    let next: number | null = null
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
      next = Math.min(current + 1, cards.length - 1)
    } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
      next = Math.max(current - 1, 0)
    } else if (event.key === 'Home') {
      next = 0
    } else if (event.key === 'End') {
      next = cards.length - 1
    }
    if (next === null) return

    event.preventDefault()
    onFocusChange(next)
    cards[next]?.focus()
  }

  return (
    <div
      ref={resultsRef}
      className="qc-results"
      role="group"
      aria-label="Search results"
      onKeyDown={handleKeyDown}
    >
      {results.map((product, index) => (
        <ProductCard
          key={`${product.id}-${index}`}
          product={product}
          rank={index + 1}
          total={results.length}
          focused={index === focus}
          onSelect={() => onFocusChange(index)}
        />
      ))}
    </div>
  )
}
