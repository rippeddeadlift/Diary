import { useCallback, useEffect, useState } from 'react'
import { Check, Clipboard, LoaderCircle, Pencil, RefreshCw } from 'lucide-react'
import { getBookLibrary } from '@/api/books'
import { Button } from '@/components/ui/button'
import {
  countTreeAuthors,
  countUnique,
  createSavedLibrary,
  formatBookLine,
  formatNumberedBooks,
  getLibraryBooks,
  type LibraryBookEntry,
  type LibraryData,
} from './book-library-model'
import {
  readReadingDates,
  readSavedLibrary,
  saveLibrarySnapshot,
  saveReadingDates,
} from './book-library-storage'

export function BookLibraryView() {
  const [initialCache] = useState(readSavedLibrary)
  const [initialReadingDates] = useState(readReadingDates)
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
  const [readingDates, setReadingDates] = useState(initialReadingDates.dates)
  const [readingError, setReadingError] = useState<string | null>(initialReadingDates.error)
  const [editingReadingDates, setEditingReadingDates] = useState(false)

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
      setCacheError(saveLibrarySnapshot(saved))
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

  const books = library ? getLibraryBooks(library) : []
  const libraryText = formatNumberedBooks(books)
  const copyText = library
    ? `Please, Suggest a new list of books, depends on the following library i already have.
    output format is copyable text with Title,Author. 
    If possible, note the original language of the book.


Library:
${libraryText}.\n\n${libraryText}`
    : ''
  const authorCount = library
    ? library.tree ? countTreeAuthors(library.tree) : countUnique(library.authors.map((author) => author.name))
    : 0
  const genreCount = library?.tree ? countUnique(library.tree.map((folder) => folder.name)) : 0
  const readCount = books.filter((book) => readingDates[book.key]).length

  function updateReadDate(book: LibraryBookEntry, date: string) {
    const nextDates = { ...readingDates }
    if (date) {
      nextDates[book.key] = date
    } else {
      delete nextDates[book.key]
    }

    const saveError = saveReadingDates(nextDates)
    if (saveError) {
      setReadingError(saveError)
      return
    }
    setReadingDates(nextDates)
    setReadingError(null)
  }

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
          <h2 className="text-lg font-semibold">{library?.tree ? 'Bücher nach Genre' : 'Autoren und Bücher'}</h2>
        </div>
        <div className="flex gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => setEditingReadingDates((editing) => !editing)}
            disabled={!library}
          >
            {editingReadingDates ? <Check /> : <Pencil />}
            {editingReadingDates ? 'Fertig' : 'Lesestatus bearbeiten'}
          </Button>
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
      {readingError ? <p role="alert" className="text-sm text-destructive">{readingError}</p> : null}
      {library ? (
        <p aria-label="Bibliotheksstatistik" className="text-sm text-muted-foreground">
          {books.length} Bücher · {authorCount} Autoren · {genreCount} Genres · {readCount} gelesen
        </p>
      ) : null}
      {library && library.authors.length === 0 ? (
        <p className="rounded-md border p-4 text-sm text-muted-foreground">
          Im Zielordner wurden noch keine Autorenordner gefunden.
        </p>
      ) : null}
      {library && books.length > 0 ? (
        <div
          aria-label="Bücherliste"
          className="overflow-x-hidden rounded-md border bg-muted/30 p-4"
          role="list"
        >
          <div className="space-y-1">
            {books.map((book, index) => {
              const readDate = readingDates[book.key] ?? ''
              return (
                <div
                  key={book.key}
                  className="flex w-full items-baseline justify-between gap-6"
                  role="listitem"
                >
                  <span
                    className="min-w-0 flex-1 truncate font-mono text-sm leading-relaxed"
                    title={formatBookLine(book, index)}
                  >
                    {formatBookLine(book, index)}
                  </span>
                  <span className="w-52 shrink-0 text-right font-mono text-sm">
                    {editingReadingDates ? (
                      <input
                        aria-label={`Gelesen am: ${book.title}`}
                        className="rounded border bg-background px-2 py-1"
                        type="date"
                        value={readDate}
                        onChange={(event) => updateReadDate(book, event.target.value)}
                      />
                    ) : readDate ? `Gelesen am ${readDate}` : null}
                  </span>
                </div>
              )
            })}
          </div>
        </div>
      ) : null}
    </section>
  )
}
