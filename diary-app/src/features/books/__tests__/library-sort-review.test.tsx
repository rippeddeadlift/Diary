import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getLibrarySortPreview, previewLibrarySort, sortLibrary } from '@/api/books'
import { LibrarySortReview } from '../library-sort-review'

vi.mock('@/api/books', () => ({
  getLibrarySortPreview: vi.fn(),
  previewLibrarySort: vi.fn(),
  sortLibrary: vi.fn(),
}))

const initialPreview = {
  ok: true,
  sourceFolder: 'F:\\documents\\Books',
  totalBooks: 1,
  booksToMove: 0,
  skipped: 1,
  alreadySorted: 0,
  conflicts: 0,
  emptyDirectoriesToRemove: 0,
  genres: [],
  items: [{
    relativePath: 'Unknown Author/Novel.epub',
    title: 'Novel',
    author: 'Ada Author',
    series: null,
    genreCandidates: [],
    suggestedGenre: null,
    genre: null,
    destination: null,
    skipReason: 'genre_not_selected' as const,
  }],
}

const reviewedPreview = {
  ...initialPreview,
  booksToMove: 1,
  skipped: 0,
  genres: ['Cozy Mystery'],
  items: [{
    ...initialPreview.items[0],
    genre: 'Cozy Mystery',
    destination: 'F:\\documents\\Books\\Cozy Mystery\\Ada Author\\Novel.epub',
    skipReason: null,
  }],
}

let clipboardDescriptor: PropertyDescriptor | undefined

describe('LibrarySortReview', () => {
  beforeEach(() => {
    clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    vi.mocked(getLibrarySortPreview).mockReset().mockResolvedValue(initialPreview)
    vi.mocked(previewLibrarySort).mockReset().mockResolvedValue(reviewedPreview)
    vi.mocked(sortLibrary).mockReset().mockResolvedValue({ ok: true, output: 'Sorted' })
    vi.stubGlobal('confirm', vi.fn(() => true))
  })

  afterEach(() => {
    cleanup()
    if (clipboardDescriptor) {
      Object.defineProperty(navigator, 'clipboard', clipboardDescriptor)
    } else {
      Reflect.deleteProperty(navigator, 'clipboard')
    }
    vi.unstubAllGlobals()
  })

  it('lets the user assign a custom genre before moving the book', async () => {
    render(<LibrarySortReview />)

    const genreInput = await screen.findByRole('combobox', { name: 'Genre für Novel' })
    fireEvent.change(genreInput, { target: { value: 'Cozy Mystery' } })
    fireEvent.click(screen.getByRole('button', { name: 'Genre-Auswahl prüfen' }))

    await waitFor(() => {
      expect(previewLibrarySort).toHaveBeenCalledWith({ 'Unknown Author/Novel.epub': 'Cozy Mystery' })
    })
    expect(await screen.findByText(/Cozy Mystery.*Ada Author/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Bibliothek sortieren' }))

    await waitFor(() => {
      expect(sortLibrary).toHaveBeenCalledWith({ 'Unknown Author/Novel.epub': 'Cozy Mystery' })
    })
  })

  it('copies pending book metadata and applies pasted AI genre assignments', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })

    render(<LibrarySortReview />)

    fireEvent.click(await screen.findByRole('button', { name: /Prompt für alle Bücher kopieren/ }))
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1))
    const prompt = writeText.mock.calls[0][0] as string
    expect(prompt).toContain('"title": "Novel"')
    expect(prompt).not.toContain('Unknown Author/Novel.epub')

    fireEvent.change(screen.getByRole('textbox', { name: 'KI-Antwort mit Genre-Zuordnungen' }), {
      target: { value: '[{"id":"1","genre":"Mystery"}]' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'KI-Zuordnungen übernehmen' }))

    expect(screen.getByRole('combobox', { name: 'Genre für Novel' })).toHaveValue('Mystery')
    fireEvent.click(screen.getByRole('button', { name: 'Genre-Auswahl prüfen' }))

    await waitFor(() => {
      expect(previewLibrarySort).toHaveBeenCalledWith({ 'Unknown Author/Novel.epub': 'Mystery' })
    })
  })

  it('includes prefilled genres in the AI prompt, allows corrections, and preserves SKIP', async () => {
    const assignedPreview = {
      ...initialPreview,
      skipped: 0,
      genres: ['Romance'],
      items: [{
        ...initialPreview.items[0],
        genreCandidates: ['Romance'],
        suggestedGenre: 'Romance',
        genre: 'Romance',
        destination: 'F:\\documents\\Books\\Romance\\Ada Author\\Novel.epub',
        skipReason: null,
      }],
    }
    vi.mocked(getLibrarySortPreview).mockResolvedValue(assignedPreview)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
    })

    render(<LibrarySortReview />)

    fireEvent.click(await screen.findByRole('button', { name: /Prompt für alle Bücher kopieren/ }))
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledTimes(1))
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(expect.stringContaining('"currentGenre": "Romance"'))

    const response = screen.getByRole('textbox', { name: 'KI-Antwort mit Genre-Zuordnungen' })
    fireEvent.change(response, { target: { value: '[{"id":"1","genre":"SKIP"}]' } })
    fireEvent.click(screen.getByRole('button', { name: 'KI-Zuordnungen übernehmen' }))
    expect(screen.getByRole('combobox', { name: 'Genre für Novel' })).toHaveValue('Romance')

    fireEvent.click(screen.getByRole('button', { name: /Prompt für alle Bücher kopieren/ }))
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledTimes(2))
    fireEvent.change(response, { target: { value: '[{"id":"1","genre":"Fantasy"}]' } })
    fireEvent.click(screen.getByRole('button', { name: 'KI-Zuordnungen übernehmen' }))
    expect(screen.getByRole('combobox', { name: 'Genre für Novel' })).toHaveValue('Fantasy')
  })

  it('allows sorting when the only action is removing empty folders', async () => {
    vi.mocked(getLibrarySortPreview).mockResolvedValue({
      ...initialPreview,
      emptyDirectoriesToRemove: 2,
    })

    render(<LibrarySortReview />)

    fireEvent.click(await screen.findByRole('button', { name: 'Bibliothek sortieren' }))

    await waitFor(() => expect(sortLibrary).toHaveBeenCalledWith({ 'Unknown Author/Novel.epub': '' }))
  })
})
