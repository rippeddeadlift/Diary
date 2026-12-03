import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getBookLibrary } from '@/api/books'
import { BookLibraryView } from '../book-library-view'

vi.mock('@/api/books', () => ({ getBookLibrary: vi.fn() }))

const connectedLibrary = {
  ok: true,
  root: 'F:\\documents\\Books',
  available: true,
  authors: [
    {
      name: 'Ada Author',
      path: 'F:\\documents\\Books\\Ada Author',
      books: [{ name: 'Book.epub', path: 'F:\\documents\\Books\\Ada Author\\Book.epub' }],
      series: [],
    },
  ],
}

const connectedGenreLibrary = {
  ...connectedLibrary,
  tree: [
    {
      name: 'Crime',
      books: [],
      folders: [
        { name: 'James Thompson', books: ['Snow Angels.epub'], folders: [] },
        {
          name: 'Jo Nesbo',
          books: [],
          folders: [{ name: 'Series 1', books: ['M.epub'], folders: [] }],
        },
      ],
    },
  ],
}

describe('BookLibraryView', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.mocked(getBookLibrary).mockReset()
  })

  afterEach(cleanup)

  it('keeps a path-free local copy available when the library drive is disconnected', async () => {
    vi.mocked(getBookLibrary)
      .mockResolvedValueOnce(connectedLibrary)
      .mockResolvedValueOnce({ ...connectedLibrary, available: false, authors: [] })

    const firstRender = render(<BookLibraryView />)
    expect(await screen.findByText(/Ada Author/)).toBeInTheDocument()
    const stored = localStorage.getItem('diary.books.library.v1')
    expect(stored).not.toBeNull()
    expect(stored).not.toContain('F:\\documents\\Books')

    firstRender.unmount()
    render(<BookLibraryView />)

    expect(await screen.findByRole('alert')).toHaveTextContent('Bibliothekslaufwerk ist derzeit nicht verfügbar')
    expect(screen.getByText(/Ada Author/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Kopieren' })).toBeEnabled()
    expect(localStorage.getItem('diary.books.library.v1')).toBe(stored)
  })

  it('shows and copies a flat numbered list with genre, author, series, and title', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })
    vi.mocked(getBookLibrary).mockResolvedValue(connectedGenreLibrary)

    render(<BookLibraryView />)

    const list = await screen.findByRole('list', { name: 'Bücherliste' })
    expect(list).toHaveTextContent('Crime')
    expect(list).toHaveTextContent('James Thompson')
    expect(list).toHaveTextContent('Snow Angels.epub')
    expect(list).toHaveTextContent('Jo Nesbo')
    expect(list).toHaveTextContent('Series 1')
    expect(screen.getByLabelText('Bibliotheksstatistik')).toHaveTextContent('2 Bücher · 2 Autoren · 1 Genres · 0 gelesen')

    fireEvent.click(screen.getByRole('button', { name: 'Kopieren' }))
    await screen.findByRole('button', { name: 'Kopiert' })
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('1. (Crime) James Thompson - Snow Angels.epub'))
  })

  it('shows read dates at the end of each line and remembers date edits locally', async () => {
    vi.mocked(getBookLibrary).mockResolvedValue(connectedGenreLibrary)
    const { unmount } = render(<BookLibraryView />)

    await screen.findByRole('list', { name: 'Bücherliste' })
    fireEvent.click(screen.getByRole('button', { name: 'Lesestatus bearbeiten' }))
    const readDate = screen.getByLabelText('Gelesen am: Snow Angels.epub')
    fireEvent.change(readDate, { target: { value: '2024-04-03' } })

    expect(screen.getByLabelText('Bibliotheksstatistik')).toHaveTextContent('1 gelesen')
    expect(readDate).toHaveValue('2024-04-03')
    expect(localStorage.getItem('diary.books.reading.v1')).toContain('2024-04-03')
    fireEvent.click(screen.getByRole('button', { name: 'Fertig' }))

    unmount()
    render(<BookLibraryView />)

    const list = await screen.findByRole('list', { name: 'Bücherliste' })
    const rows = screen.getAllByRole('listitem')
    expect(rows[0]).toHaveTextContent('Gelesen am 2024-04-03')
    expect(rows[1]).not.toHaveTextContent('Gelesen am')
    expect(list).toHaveTextContent('1. (Crime) James Thompson - Snow Angels.epub')
  })
})
