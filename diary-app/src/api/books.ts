export type BookSortItem = {
  sourceName: string
  title: string
  author: string
  genre: string | null
  genreCandidates: string[]
  series: string | null
  destination: string | null
  alreadyExists: boolean
  skipReason: 'destination_exists' | 'duplicate_target' | 'genre_not_selected' | null
  conflictPath: string | null
  conflictSource: string | null
}

export type BookSortPreview = {
  ok: boolean
  sourceFolder: string
  targetFolder: string
  totalBooks: number
  booksToMove: number
  alreadyExists: number
  skipped: number
  seriesBooks: number
  existingGenres: string[]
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
  tree?: BookLibraryFolder[]
}

export type BookLibraryFolder = {
  name: string
  books: string[]
  folders: BookLibraryFolder[]
}

export type BookReadingDates = Record<string, string>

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

export function previewBookSort(genreOverrides: Record<string, string>): Promise<BookSortPreview> {
  return requestBooksApi(
    '/api/books/preview',
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(genreOverrides) },
    'Die Sortiervorschau konnte nicht aktualisiert werden.'
  )
}

export function getBookLibrary(): Promise<BookLibrary> {
  return requestBooksApi('/api/books/library', undefined, 'Die Bücherbibliothek konnte nicht geladen werden.')
}

export function getBookReadingDates(): Promise<{ dates: BookReadingDates }> {
  return requestBooksApi('/api/books/reading-dates', undefined, 'Der Lesestatus konnte nicht geladen werden.')
}

export function saveBookReadingDates(dates: BookReadingDates): Promise<{ dates: BookReadingDates }> {
  return requestBooksApi(
    '/api/books/reading-dates',
    { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(dates) },
    'Der Lesestatus konnte nicht gespeichert werden.'
  )
}

export function sortBooks(genreOverrides: Record<string, string>): Promise<BookSortResult> {
  return requestBooksApi(
    '/api/books/sort',
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(genreOverrides) },
    'Die Bücher konnten nicht sortiert werden.'
  )
}
