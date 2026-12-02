import { useCallback, useEffect, useState } from 'react'
import { Check, Clipboard, LoaderCircle, RefreshCw } from 'lucide-react'
import { getBookLibrary, type BookLibrary, type BookLibraryFolder } from '@/api/books'
import { Button } from '@/components/ui/button'

type LibraryBook = { name: string }
type LibrarySeries = { name: string; books: LibraryBook[] }
type LibraryAuthor = { name: string; books: LibraryBook[]; series: LibrarySeries[] }
type LibraryData = { authors: LibraryAuthor[]; tree?: BookLibraryFolder[] }
type SavedLibrary = { savedAt: number; authors: LibraryAuthor[]; tree?: BookLibraryFolder[] }
type CacheReadResult = { saved: SavedLibrary | null; error: string | null }

const LIBRARY_CACHE_KEY = 'diary.books.library.v1'

export function BookLibraryView() {
  const [initialCache] = useState(readSavedLibrary)
  const [library, setLibrary] = useState<LibraryData | null>(
    initialCache.saved ? { authors: initialCache.saved.authors, tree: initialCache.saved.tree } : null
  )
  const [savedAt, setSavedAt] = useState<number | null>(initialCache.saved?.savedAt ?? null)
  const [usingSavedLibrary, setUsingSavedLibrary] = useState(initialCache.saved !== null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [cacheError, setCacheError] = useState(initialCache.error)
  const [copyError, setCopyError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const loadLibrary = useCallback(async () => {
    setLoading(true)
    setError(null)
    setCopyError(null)
    setCopied(false)
    try {
      const result = await getBookLibrary()
      if (result.available !== true) {
        setUsingSavedLibrary(true)
        setError(
          result.available === false
            ? 'Das Bibliothekslaufwerk ist derzeit nicht verfügbar.'
            : 'Das Backend unterstützt den lokalen Bibliotheksspeicher noch nicht. Bitte starte es neu.'
        )
        return
      }

      const saved = createSavedLibrary(result)
      setLibrary({ authors: saved.authors, tree: saved.tree })
      setSavedAt(saved.savedAt)
      setUsingSavedLibrary(false)
      try {
        window.localStorage.setItem(LIBRARY_CACHE_KEY, JSON.stringify(saved))
        setCacheError(null)
      } catch (reason) {
        setCacheError(
          reason instanceof Error ? `Die Bibliothek konnte nicht lokal gespeichert werden: ${reason.message}` : 'Die Bibliothek konnte nicht lokal gespeichert werden.'
        )
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Die Bücherbibliothek konnte nicht geladen werden.')
      setUsingSavedLibrary(true)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadLibrary()
  }, [loadLibrary])

  const libraryText = library ? (library.tree ? formatFolderTree(library.tree) : formatLibraryTree(library.authors)) : ''
  const copyText = library
    ? `Hey, welche Autoren oder Bücher könntest du mir empfehlen? Hier sind alle Autoren und Bücher aus meiner Bibliothek:\n\n${libraryText}`
    : ''
  const authorCount = library && !library.tree
    ? new Set(library.authors.map((author) => author.name.trim().toLocaleLowerCase())).size
    : null
  const bookCount = library?.authors.reduce(
    (total, author) => total + author.books.length + author.series.reduce((seriesTotal, series) => seriesTotal + series.books.length, 0),
    0
  )
  const displayedBookCount = library?.tree ? countFolderBooks(library.tree) : bookCount

  async function copyLibrary() {
    setCopyError(null)
    setCopied(false)
    try {
      if (!navigator.clipboard) {
        throw new Error('Die Zwischenablage ist in diesem Browser nicht verfügbar.')
      }
      await navigator.clipboard.writeText(copyText)
      setCopied(true)
    } catch (reason) {
      setCopyError(reason instanceof Error ? reason.message : 'Die Bibliotheksliste konnte nicht kopiert werden.')
    }
  }

  return (
    <section aria-label="Bücherbibliothek" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{library?.tree ? 'Ordner und Bücher' : 'Autoren und Bücher'}</h2>
          {displayedBookCount !== undefined ? (
            <p aria-label="Bibliotheksstatistik" className="mt-1 text-sm text-muted-foreground">
              {authorCount !== null ? `${authorCount} verschiedene Autoren · ` : ''}{displayedBookCount} Bücher
            </p>
          ) : null}
        </div>
        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={() => void loadLibrary()} disabled={loading}>
            {loading ? <LoaderCircle className="animate-spin" /> : <RefreshCw />}
            Aktualisieren
          </Button>
          <Button type="button" onClick={() => void copyLibrary()} disabled={!library}>
            {copied ? <Check /> : <Clipboard />}
            {copied ? 'Kopiert' : 'Kopieren'}
          </Button>
        </div>
      </div>

      {loading && !library ? (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <LoaderCircle className="h-4 w-4 animate-spin" /> Bibliothek wird geladen…
        </p>
      ) : null}
      {library && usingSavedLibrary ? (
        <p role="status" className="text-sm text-muted-foreground">
          Gespeicherter Stand{savedAt ? ` vom ${new Date(savedAt).toLocaleString()}` : ''}.
          {loading ? ' Verbindung wird geprüft…' : ' Die lokale Ansicht bleibt verfügbar.'}
        </p>
      ) : null}
      {error ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-destructive">
            {library ? `Aktualisierung nicht möglich; die gespeicherte Ansicht bleibt erhalten. ${error}` : error}
          </p>
          <Button type="button" variant="outline" onClick={() => void loadLibrary()} disabled={loading}>
            Erneut versuchen
          </Button>
        </div>
      ) : null}
      {cacheError ? <p role="alert" className="text-sm text-destructive">{cacheError}</p> : null}
      {copyError ? <p role="alert" className="text-sm text-destructive">{copyError}</p> : null}
      {library && library.authors.length === 0 ? (
        <p className="rounded-md border p-4 text-sm text-muted-foreground">
          Im Zielordner wurden noch keine Autorenordner gefunden.
        </p>
      ) : null}
      {library && library.authors.length > 0 ? (
        <div className="overflow-auto rounded-md border bg-muted/30 p-4">
          <pre
            tabIndex={0}
            aria-label="Kopierbare Liste aller Autoren und Bücher"
            className="min-w-max select-text font-mono text-sm leading-relaxed"
          >
            <code>{libraryText}</code>
          </pre>
        </div>
      ) : null}
    </section>
  )
}

function formatLibraryTree(authors: LibraryAuthor[]) {
  const lines: string[] = []

  authors.forEach((author, authorIndex) => {
    const isLastAuthor = authorIndex === authors.length - 1
    const authorPrefix = isLastAuthor ? '    ' : '│   '
    const authorBranch = isLastAuthor ? '└── ' : '├── '
    lines.push(`${authorBranch}${author.name}`)

    const entries = [
      ...author.books.map((book) => ({ name: book.name, series: null })),
      ...author.series.map((series) => ({ name: series.name, series })),
    ]

    if (entries.length === 0) {
      lines.push(`${authorPrefix}└── (keine EPUB-Bücher)`)
      return
    }

    entries.forEach((entry, entryIndex) => {
      const isLastEntry = entryIndex === entries.length - 1
      const branch = isLastEntry ? '└── ' : '├── '
      lines.push(`${authorPrefix}${branch}${entry.name}`)

      if (entry.series) {
        const books = entry.series.books
        const seriesPrefix = `${authorPrefix}${isLastEntry ? '    ' : '│   '}`
        books.forEach((book, bookIndex) => {
          const bookBranch = bookIndex === books.length - 1 ? '└── ' : '├── '
          lines.push(`${seriesPrefix}${bookBranch}${book.name}`)
        })
      }
    })
  })

  return lines.join('\n')
}

function createSavedLibrary(library: BookLibrary): SavedLibrary {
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

function readSavedLibrary(): CacheReadResult {
  try {
    const raw = window.localStorage.getItem(LIBRARY_CACHE_KEY)
    if (!raw) return { saved: null, error: null }

    let value: unknown
    try {
      value = JSON.parse(raw)
    } catch {
      window.localStorage.removeItem(LIBRARY_CACHE_KEY)
      return { saved: null, error: 'Der lokal gespeicherte Bibliotheksstand war ungültig und wurde verworfen.' }
    }

    if (!isSavedLibrary(value)) {
      window.localStorage.removeItem(LIBRARY_CACHE_KEY)
      return { saved: null, error: 'Der lokal gespeicherte Bibliotheksstand war ungültig und wurde verworfen.' }
    }

    return { saved: value, error: null }
  } catch (reason) {
    return {
      saved: null,
      error: reason instanceof Error
        ? `Der lokale Bibliotheksspeicher ist nicht verfügbar: ${reason.message}`
        : 'Der lokale Bibliotheksspeicher ist nicht verfügbar.',
    }
  }
}

function isSavedLibrary(value: unknown): value is SavedLibrary {
  return isRecord(value)
    && typeof value.savedAt === 'number'
    && Number.isFinite(value.savedAt)
    && Array.isArray(value.authors)
    && value.authors.every(isLibraryAuthor)
    && (value.tree === undefined || (Array.isArray(value.tree) && value.tree.every(isLibraryFolder)))
}

function isLibraryFolder(value: unknown): value is BookLibraryFolder {
  return isRecord(value)
    && typeof value.name === 'string'
    && Array.isArray(value.books)
    && value.books.every((book) => typeof book === 'string')
    && Array.isArray(value.folders)
    && value.folders.every(isLibraryFolder)
}

function formatFolderTree(folders: BookLibraryFolder[]) {
  const lines: string[] = []
  const visit = (nodes: BookLibraryFolder[], books: string[], prefix: string) => {
    const entries = [
      ...nodes.map((folder) => ({ name: folder.name, folder })),
      ...books.map((name) => ({ name, folder: null })),
    ]
    entries.forEach((entry, index) => {
      const last = index === entries.length - 1
      lines.push(`${prefix}${last ? '└── ' : '├── '}${entry.name}`)
      if (entry.folder) {
        visit(entry.folder.folders, entry.folder.books, `${prefix}${last ? '    ' : '│   '}`)
      }
    })
  }
  visit(folders, [], '')
  return lines.join('\n')
}

function countFolderBooks(folders: BookLibraryFolder[]): number {
  return folders.reduce(
    (total, folder) => total + folder.books.length + countFolderBooks(folder.folders),
    0
  )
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
