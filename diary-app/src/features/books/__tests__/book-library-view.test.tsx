import { cleanup, render, screen } from '@testing-library/react'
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
})
