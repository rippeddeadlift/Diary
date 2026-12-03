import type { BookLibrary, BookLibraryFolder } from '@/api/books'

export type LibraryBook = { name: string }
export type LibrarySeries = { name: string; books: LibraryBook[] }
export type LibraryAuthor = { name: string; books: LibraryBook[]; series: LibrarySeries[] }
export type LibraryData = { authors: LibraryAuthor[]; tree?: BookLibraryFolder[] }
export type SavedLibrary = { savedAt: number; authors: LibraryAuthor[]; tree?: BookLibraryFolder[] }
export type LibraryBookEntry = {
  key: string
  genre: string | null
  author: string | null
  series: string | null
  title: string
}

export function getLibraryBooks(library: LibraryData): LibraryBookEntry[] {
  const entries: Array<Omit<LibraryBookEntry, 'key'>> = []
  if (library.tree) {
    const visit = (folders: BookLibraryFolder[], path: string[]) => {
      folders.forEach((folder) => {
        const currentPath = [...path, folder.name]
        folder.books.forEach((title) => {
          entries.push({
            genre: currentPath[0] ?? null,
            author: currentPath[1] ?? null,
            series: currentPath.length > 2 ? currentPath.slice(2).join(' / ') : null,
            title,
          })
        })
        visit(folder.folders, currentPath)
      })
    }
    visit(library.tree, [])
  } else {
    library.authors.forEach((author) => {
      author.books.forEach((book) => entries.push({
        genre: null,
        author: author.name,
        series: null,
        title: book.name,
      }))
      author.series.forEach((series) => series.books.forEach((book) => entries.push({
        genre: null,
        author: author.name,
        series: series.name,
        title: book.name,
      })))
    })
  }
  return entries.map((entry) => ({ ...entry, key: createBookKey(entry) }))
}

export function createSavedLibrary(library: BookLibrary): SavedLibrary {
  return {
    savedAt: Date.now(),
    authors: library.authors.map((author) => ({
      name: author.name,
      books: author.books.map(({ name }) => ({ name })),
      series: author.series.map((series) => ({
        name: series.name,
        books: series.books.map(({ name }) => ({ name })),
      })),
    })),
    tree: library.tree,
  }
}

export function formatNumberedBooks(
  entries: Array<{ genre: string | null; author: string | null; series: string | null; title: string }>
): string {
  return entries.map(formatBookLine).join('\n')
}

export function formatBookLine(
  entry: { genre: string | null; author: string | null; series: string | null; title: string },
  index: number
): string {
  const genre = entry.genre ? `(${entry.genre})` : '(Genre unknown)'
  const author = entry.author ?? 'Unknown author'
  const series = entry.series ? ` (Series: ${entry.series})` : ''
  return `${index + 1}. ${genre} ${author}${series} - ${entry.title}`
}

export function countTreeAuthors(folders: BookLibraryFolder[]): number {
  return countUnique(folders.flatMap((genre) => genre.folders.map((author) => author.name)))
}

export function countUnique(names: string[]): number {
  return new Set(names.map((name) => name.trim().toLocaleLowerCase()).filter(Boolean)).size
}

export function isSavedLibrary(value: unknown): value is SavedLibrary {
  return isRecord(value)
    && typeof value.savedAt === 'number'
    && Number.isFinite(value.savedAt)
    && Array.isArray(value.authors)
    && value.authors.every(isLibraryAuthor)
    && (value.tree === undefined || (Array.isArray(value.tree) && value.tree.every(isLibraryFolder)))
}

function createBookKey(book: Omit<LibraryBookEntry, 'key'>): string {
  return JSON.stringify([book.genre, book.author, book.series, book.title])
}

function isLibraryFolder(value: unknown): value is BookLibraryFolder {
  return isRecord(value)
    && typeof value.name === 'string'
    && Array.isArray(value.books)
    && value.books.every((book) => typeof book === 'string')
    && Array.isArray(value.folders)
    && value.folders.every(isLibraryFolder)
}

function isLibraryAuthor(value: unknown): value is LibraryAuthor {
  return isRecord(value)
    && typeof value.name === 'string'
    && Array.isArray(value.books)
    && value.books.every(isLibraryBook)
    && Array.isArray(value.series)
    && value.series.every(isLibrarySeries)
}

function isLibrarySeries(value: unknown): value is LibrarySeries {
  return isRecord(value)
    && typeof value.name === 'string'
    && Array.isArray(value.books)
    && value.books.every(isLibraryBook)
}

function isLibraryBook(value: unknown): value is LibraryBook {
  return isRecord(value) && typeof value.name === 'string'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}
