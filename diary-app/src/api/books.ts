export type BookSortItem = {
  sourceName: string
  title: string
  author: string
  series: string | null
  destination: string
  alreadyExists: boolean
  skipReason: 'destination_exists' | 'duplicate_target' | null
}

export type BookSortPreview = {
  ok: boolean
  sourceFolder: string
  targetFolder: string
  totalBooks: number
  booksToMove: number
  alreadyExists: number
  seriesBooks: number
  newAuthors: string[]
  existingAuthors: string[]
  items: BookSortItem[]
}

export type BookSortResult = {
  ok: boolean
  output: string
}

export type BookLibraryBook = {
  name: string
  path: string
}

export type BookLibrarySeries = {
  name: string
  path: string
  books: BookLibraryBook[]
}

export type BookLibraryAuthor = {
  name: string
  path: string
  books: BookLibraryBook[]
  series: BookLibrarySeries[]
}

export type BookLibrary = {
  ok: boolean
  root: string
  available: boolean
  authors: BookLibraryAuthor[]
}

async function requestBooksApi<T>(path: string, init?: RequestInit, fallback?: string): Promise<T> {
  const response = await fetch(path, { ...init, cache: 'no-store' })
  const contentType = response.headers.get('content-type')?.toLowerCase() ?? ''
  if (!contentType.includes('json')) {
    throw new Error(
      `Diary-Backend antwortet auf ${path} mit ${contentType || 'unbekanntem Inhalt'} statt JSON (HTTP ${response.status}). ` +
      'Bitte Backend neu starten und die Seite neu laden.'
    )
  }

  const payload = await response.json() as { detail?: unknown } & T
  if (!response.ok) {
    throw new Error(typeof payload.detail === 'string' ? payload.detail : fallback)
  }
  return payload
}

export function getBookSortPreview(): Promise<BookSortPreview> {
  return requestBooksApi('/api/books/preview', undefined, 'Die Sortiervorschau konnte nicht geladen werden.')
}

export function getBookLibrary(): Promise<BookLibrary> {
  return requestBooksApi('/api/books/library', undefined, 'Die Bücherbibliothek konnte nicht geladen werden.')
}

export function sortBooks(): Promise<BookSortResult> {
  return requestBooksApi('/api/books/sort', { method: 'POST' }, 'Die Bücher konnten nicht sortiert werden.')
}
