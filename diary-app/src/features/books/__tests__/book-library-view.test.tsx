import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getBookLibrary, getBookReadingDates, saveBookReadingDates } from '@/api/books'
import { BookLibraryView } from '../book-library-view'

vi.mock('@/api/books', () => ({
  getBookLibrary: vi.fn(),
  getBookReadingDates: vi.fn(),
  saveBookReadingDates: vi.fn(),
}))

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
  let persistedReadingDates: Record<string, string>

  beforeEach(() => {
    localStorage.clear()
    persistedReadingDates = {}
    vi.mocked(getBookLibrary).mockReset()
    vi.mocked(getBookReadingDates).mockReset().mockImplementation(async () => ({
      dates: { ...persistedReadingDates },
    }))
    vi.mocked(saveBookReadingDates).mockReset().mockImplementation(async (dates) => {
      persistedReadingDates = { ...dates }
      return { dates: { ...dates } }
    })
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
    expect(screen.getByRole('button', { name: 'Prompt kopieren' })).toBeEnabled()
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

    const promptButton = screen.getByRole('button', { name: 'Prompt kopieren' })
    await waitFor(() => expect(promptButton).toBeEnabled())
    fireEvent.keyDown(promptButton, { key: 'ArrowDown' })
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Neue Empfehlungen' }))
    await screen.findByRole('button', { name: /Prompt kopiert/ })
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('1. (Crime) James Thompson - Snow Angels.epub'))
  })

  it('sorts the library by genre or author', async () => {
    vi.mocked(getBookLibrary).mockResolvedValue({
      ...connectedGenreLibrary,
      tree: [
        {
          name: 'Z Genre',
          books: [],
          folders: [{ name: 'Ada Author', books: ['Ada Book.epub'], folders: [] }],
        },
        {
          name: 'A Genre',
          books: [],
          folders: [{ name: 'Zoe Author', books: ['Zoe Book.epub'], folders: [] }],
        },
      ],
    })

    render(<BookLibraryView />)

    const list = await screen.findByRole('list', { name: 'Bücherliste' })
    expect(screen.getByRole('button', { name: 'Genre' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('Zoe Author')

    fireEvent.click(screen.getByRole('button', { name: 'Autor' }))

    expect(screen.getByRole('button', { name: 'Autor' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('Ada Author')
    expect(list).toHaveTextContent('Z Genre')
  })

  it('includes every read book in the copied prompt without duplicating the library', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })
    vi.mocked(getBookLibrary).mockResolvedValue(connectedGenreLibrary)
    persistedReadingDates = {
      [JSON.stringify(['Crime', 'James Thompson', null, 'Snow Angels.epub'])]: '2024-04-03',
      [JSON.stringify(['Crime', 'Jo Nesbo', 'Series 1', 'M.epub'])]: '2024-05-04',
    }

    render(<BookLibraryView />)

    await screen.findByRole('list', { name: 'Bücherliste' })
    const promptButton = screen.getByRole('button', { name: 'Prompt kopieren' })
    await waitFor(() => expect(promptButton).toBeEnabled())
    fireEvent.keyDown(promptButton, { key: 'ArrowDown' })
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Neue Empfehlungen' }))
    await screen.findByRole('button', { name: /Prompt kopiert/ })

    const copiedText = vi.mocked(writeText).mock.calls[0][0]
    expect(copiedText).toContain('Books I have already read (do not suggest these again):')
    expect(copiedText).toContain('1. (Crime) James Thompson - Snow Angels.epub')
    expect(copiedText).toContain('2. (Crime) Jo Nesbo (Series: Series 1) - M.epub')
    expect(copiedText.match(/Books I already own:/g)).toHaveLength(1)
  })

  it('copies author- and genre-specific prompts with the full ownership and reading context', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })
    vi.mocked(getBookLibrary).mockResolvedValue({
      ...connectedGenreLibrary,
      tree: [
        ...connectedGenreLibrary.tree,
        {
          name: 'Fantasy',
          books: [],
          folders: [{ name: 'Terry Pratchett', books: ['Discworld.epub'], folders: [] }],
        },
      ],
    })
    persistedReadingDates = {
      [JSON.stringify(['Crime', 'Jo Nesbo', 'Series 1', 'M.epub'])]: '2024-05-04',
    }

    render(<BookLibraryView />)

    const promptButton = await screen.findByRole('button', { name: 'Prompt kopieren' })
    await waitFor(() => expect(promptButton).toBeEnabled())
    fireEvent.keyDown(promptButton, { key: 'ArrowDown' })
    const authorSubmenu = await screen.findByRole('menuitem', { name: 'Mehr vom selben Autor' })
    fireEvent.click(authorSubmenu)
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Jo Nesbo' }))

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1))
    expect(writeText.mock.calls[0][0]).toContain('another book by "Jo Nesbo"')
    expect(writeText.mock.calls[0][0]).toContain('Books I have already read (do not suggest these again):')
    expect(writeText.mock.calls[0][0]).toContain('1. (Crime) Jo Nesbo (Series: Series 1) - M.epub')

    fireEvent.keyDown(screen.getByRole('button', { name: /Prompt kopiert/ }), { key: 'ArrowDown' })
    const genreSubmenu = await screen.findByRole('menuitem', { name: 'Mehr aus diesem Genre' })
    fireEvent.click(genreSubmenu)
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Crime' }))

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2))
    expect(writeText.mock.calls[1][0]).toContain('in the "Crime" genre')
    expect(writeText.mock.calls[1][0]).toContain('Books I own in the "Crime" genre:')
    expect(writeText.mock.calls[1][0]).toContain('M.epub')
    expect(writeText.mock.calls[1][0]).not.toContain('Discworld.epub')
    expect(writeText.mock.calls[1][0]).not.toContain('Fantasy')
  })

  it('saves read dates on the server and restores them after browser storage is cleared', async () => {
    vi.mocked(getBookLibrary).mockResolvedValue(connectedGenreLibrary)
    const { unmount } = render(<BookLibraryView />)

    await screen.findByRole('list', { name: 'Bücherliste' })
    const editButton = screen.getByRole('button', { name: 'Lesestatus bearbeiten' })
    await waitFor(() => expect(editButton).toBeEnabled())
    fireEvent.click(editButton)
    const readDate = screen.getByLabelText('Gelesen am: Snow Angels.epub')
    fireEvent.change(readDate, { target: { value: '2024-04-03' } })

    const bookKey = JSON.stringify(['Crime', 'James Thompson', null, 'Snow Angels.epub'])
    await waitFor(() => expect(persistedReadingDates).toEqual({ [bookKey]: '2024-04-03' }))
    expect(screen.getByLabelText('Bibliotheksstatistik')).toHaveTextContent('1 gelesen')
    expect(readDate).toHaveValue('2024-04-03')
    expect(localStorage.getItem('diary.books.reading.v1')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Fertig' }))

    unmount()
    localStorage.clear()
    render(<BookLibraryView />)

    const list = await screen.findByRole('list', { name: 'Bücherliste' })
    await waitFor(() => expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('Gelesen am 2024-04-03'))
    const rows = screen.getAllByRole('listitem')
    expect(rows[0]).toHaveTextContent('Gelesen am 2024-04-03')
    expect(rows[1]).not.toHaveTextContent('Gelesen am')
    expect(list).toHaveTextContent('1. (Crime) James Thompson - Snow Angels.epub')
  })

  it('migrates existing browser-saved reading dates to the server', async () => {
    vi.mocked(getBookLibrary).mockResolvedValue(connectedGenreLibrary)
    const bookKey = JSON.stringify(['Crime', 'James Thompson', null, 'Snow Angels.epub'])
    localStorage.setItem('diary.books.reading.v1', JSON.stringify({ [bookKey]: '2024-04-03' }))

    render(<BookLibraryView />)

    expect(await screen.findByText(/Gelesen am 2024-04-03/)).toBeInTheDocument()
    await waitFor(() => expect(saveBookReadingDates).toHaveBeenCalledWith({ [bookKey]: '2024-04-03' }))
    expect(localStorage.getItem('diary.books.reading.v1')).toBeNull()
  })

  it('shows a save error and does not present an unsaved read date as saved', async () => {
    vi.mocked(getBookLibrary).mockResolvedValue(connectedGenreLibrary)
    vi.mocked(saveBookReadingDates).mockRejectedValueOnce(new Error('Disk is full'))
    render(<BookLibraryView />)

    await screen.findByRole('list', { name: 'Bücherliste' })
    const editButton = screen.getByRole('button', { name: 'Lesestatus bearbeiten' })
    await waitFor(() => expect(editButton).toBeEnabled())
    fireEvent.click(editButton)
    const readDate = screen.getByLabelText('Gelesen am: Snow Angels.epub')
    fireEvent.change(readDate, { target: { value: '2024-04-03' } })

    expect(await screen.findByRole('alert')).toHaveTextContent('Disk is full')
    expect(readDate).toHaveValue('')
    expect(screen.getByLabelText('Bibliotheksstatistik')).toHaveTextContent('0 gelesen')
  })
})
