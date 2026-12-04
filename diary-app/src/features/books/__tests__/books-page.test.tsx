import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getBookSortPreview, previewBookSort, sortBooks } from '@/api/books'
import { BooksPage } from '../books-page'

vi.mock('@/api/books', () => ({
  getBookSortPreview: vi.fn(),
  previewBookSort: vi.fn(),
  sortBooks: vi.fn(),
  getBookLibrary: vi.fn(),
  getBookReadingDates: vi.fn(),
  saveBookReadingDates: vi.fn(),
}))

const initialPreview = {
  ok: true,
  sourceFolder: 'C:\\Downloads\\Incoming',
  targetFolder: 'F:\\documents\\Books',
  totalBooks: 2,
  booksToMove: 0,
  alreadyExists: 0,
  skipped: 2,
  seriesBooks: 0,
  existingGenres: ['Historical Fiction'],
  newAuthors: [],
  existingAuthors: [],
  items: [
    {
      sourceName: 'intake-01.epub',
      title: 'New Novel One',
      author: 'Ada Author',
      genre: null,
      genreCandidates: ['Fantasy'],
      series: null,
      destination: null,
      alreadyExists: false,
      skipReason: 'genre_not_selected' as const,
      conflictPath: null,
      conflictSource: null,
    },
    {
      sourceName: 'intake-02.epub',
      title: 'New Novel Two',
      author: 'Bea Author',
      genre: null,
      genreCandidates: ['Mystery'],
      series: null,
      destination: null,
      alreadyExists: false,
      skipReason: 'genre_not_selected' as const,
      conflictPath: null,
      conflictSource: null,
    },
  ],
}

const readyPreview = {
  ...initialPreview,
  booksToMove: 2,
  skipped: 0,
  items: [
    {
      ...initialPreview.items[0],
      genre: 'Fantasy',
      destination: 'F:\\documents\\Books\\Fantasy\\Ada Author\\New Novel One.epub',
      skipReason: null,
    },
    {
      ...initialPreview.items[1],
      genre: 'Mystery',
      destination: 'F:\\documents\\Books\\Mystery\\Bea Author\\New Novel Two.epub',
      skipReason: null,
    },
  ],
}

let clipboardDescriptor: PropertyDescriptor | undefined

describe('BooksPage incoming transfer', () => {
  beforeEach(() => {
    clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    vi.mocked(getBookSortPreview).mockReset().mockResolvedValue(initialPreview)
    vi.mocked(previewBookSort).mockReset().mockResolvedValue(readyPreview)
    vi.mocked(sortBooks).mockReset().mockResolvedValue({ ok: true, output: 'Transferred' })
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

  it('validates the whole batch and transfers it from one action', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })
    render(<BooksPage />)

    const transferButton = await screen.findByRole('button', { name: 'Gesamten Stapel transferieren' })
    expect(transferButton).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: /KI-Prompt für neue Bücher kopieren/ }))
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1))

    const prompt = writeText.mock.calls[0][0] as string
    expect(prompt).toContain('"title": "New Novel One"')
    expect(prompt).toContain('"title": "New Novel Two"')
    expect(prompt).toContain('"existingGenres": [')
    expect(prompt).toContain('"Historical Fiction"')
    expect(prompt).not.toContain('intake-01.epub')
    expect(prompt).not.toContain('Old Library Book')

    const response = screen.getByRole('textbox', { name: 'KI-Antwort mit Genres für neue Bücher' })
    fireEvent.change(response, { target: { value: '[{"id":"1","genre":"Fantasy"}]' } })
    fireEvent.click(screen.getByRole('button', { name: 'KI-Zuordnungen übernehmen' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('lässt 1 Buch-Zuordnung')
    expect(sortBooks).not.toHaveBeenCalled()

    fireEvent.change(response, {
      target: { value: '[{"id":"1","genre":"Fantasy"},{"id":"2","genre":"Mystery"}]' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'KI-Zuordnungen übernehmen' }))
    expect(screen.getByRole('combobox', { name: 'Genre für New Novel One' })).toHaveValue('Fantasy')
    expect(screen.getByRole('combobox', { name: 'Genre für New Novel Two' })).toHaveValue('Mystery')
    fireEvent.click(transferButton)
    await waitFor(() => expect(previewBookSort).toHaveBeenCalledWith({
      'intake-01.epub': 'Fantasy',
      'intake-02.epub': 'Mystery',
    }))
    await waitFor(() => expect(sortBooks).toHaveBeenCalledWith({
      'intake-01.epub': 'Fantasy',
      'intake-02.epub': 'Mystery',
    }))
  })

  it('shows missing genres on transfer click instead of disabling the button', async () => {
    vi.mocked(previewBookSort).mockResolvedValue(initialPreview)
    render(<BooksPage />)

    const transferButton = await screen.findByRole('button', { name: 'Gesamten Stapel transferieren' })
    expect(transferButton).toBeEnabled()
    fireEvent.click(transferButton)

    expect(await screen.findByRole('alert')).toHaveTextContent('2 Buch/Bücher ohne Genre')
    expect(screen.getByRole('alert')).toHaveTextContent('Es wurde nichts verschoben')
    expect(sortBooks).not.toHaveBeenCalled()
  })

  it('skips an existing duplicate and transfers the rest of the batch', async () => {
    vi.mocked(previewBookSort).mockResolvedValue({
      ...readyPreview,
      booksToMove: 1,
      alreadyExists: 1,
      items: [
        {
          ...readyPreview.items[0],
          alreadyExists: true,
          skipReason: 'destination_exists',
          conflictPath: 'F:\\documents\\Books\\Fantasy\\Ada Author\\New Novel One.epub',
        },
        {
          ...readyPreview.items[1],
          alreadyExists: false,
          skipReason: null,
        },
      ],
    })
    render(<BooksPage />)

    fireEvent.change(await screen.findByRole('combobox', { name: 'Genre für New Novel One' }), { target: { value: 'Fantasy' } })
    fireEvent.change(screen.getByRole('combobox', { name: 'Genre für New Novel Two' }), { target: { value: 'Mystery' } })
    fireEvent.click(await screen.findByRole('button', { name: 'Gesamten Stapel transferieren' }))

    await waitFor(() => expect(sortBooks).toHaveBeenCalledWith({
      'intake-01.epub': 'Fantasy',
      'intake-02.epub': 'Mystery',
    }))
    expect(await screen.findByLabelText('Sortierergebnis')).toHaveTextContent('Transferred')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
})
