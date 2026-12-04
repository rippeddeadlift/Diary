import { useCallback, useEffect, useState } from 'react'
import {
  BookOpen,
  Check,
  ChevronDown,
  Clipboard,
  LoaderCircle,
  Pencil,
  RefreshCw,
  Sparkles,
  Tags,
  UserRound,
} from 'lucide-react'
import { getBookLibrary, getBookReadingDates, saveBookReadingDates } from '@/api/books'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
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
  clearLegacyReadingDates,
  readLegacyReadingDates,
  readSavedLibrary,
  saveLibrarySnapshot,
} from './book-library-storage'

export function BookLibraryView() {
  const [initialCache] = useState(readSavedLibrary)
  const [initialReadingDates] = useState(readLegacyReadingDates)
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
  const [readingDatesLoading, setReadingDatesLoading] = useState(true)
  const [savingReadingDates, setSavingReadingDates] = useState(false)
  const [editingReadingDates, setEditingReadingDates] = useState(false)
  const [sortBy, setSortBy] = useState<'genre' | 'author'>('genre')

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

  const loadReadingDates = useCallback(async () => {
    setReadingDatesLoading(true)
    try {
      const result = await getBookReadingDates()
      const dates = { ...initialReadingDates.dates, ...result.dates }
      const hasUnmigratedDates = Object.keys(initialReadingDates.dates)
        .some((key) => !(key in result.dates))
      if (hasUnmigratedDates) {
        await saveBookReadingDates(dates)
      }

      const cleanupError = Object.keys(initialReadingDates.dates).length > 0
        ? clearLegacyReadingDates()
        : null
      setReadingDates(dates)
      setReadingError(cleanupError)
    } catch (reason) {
      setReadingError(reason instanceof Error ? reason.message : 'Der Lesestatus konnte nicht geladen werden.')
    } finally {
      setReadingDatesLoading(false)
    }
  }, [initialReadingDates])

  useEffect(() => {
    void loadReadingDates()
  }, [loadReadingDates])

  const sortMode = library?.tree ? sortBy : 'author'
  const books = library
    ? getLibraryBooks(library).sort((left, right) => {
      const primary = sortMode === 'genre'
        ? (left.genre ?? '').localeCompare(right.genre ?? '', 'de', { sensitivity: 'base', numeric: true })
        : (left.author ?? '').localeCompare(right.author ?? '', 'de', { sensitivity: 'base', numeric: true })
      if (primary !== 0) return primary

      const secondary = sortMode === 'genre'
        ? (left.author ?? '').localeCompare(right.author ?? '', 'de', { sensitivity: 'base', numeric: true })
        : (left.genre ?? '').localeCompare(right.genre ?? '', 'de', { sensitivity: 'base', numeric: true })
      if (secondary !== 0) return secondary

      return left.title.localeCompare(right.title, 'de', { sensitivity: 'base', numeric: true })
    })
    : []
  const authors = [...new Set(books.map((book) => book.author).filter((author): author is string => Boolean(author)))]
    .sort((left, right) => left.localeCompare(right, 'de', { sensitivity: 'base' }))
  const genres = [...new Set(books.map((book) => book.genre).filter((genre): genre is string => Boolean(genre)))]
    .sort((left, right) => left.localeCompare(right, 'de', { sensitivity: 'base' }))
  const authorCount = library
    ? library.tree ? countTreeAuthors(library.tree) : countUnique(library.authors.map((author) => author.name))
    : 0
  const genreCount = library?.tree ? countUnique(library.tree.map((folder) => folder.name)) : 0
  const readCount = books.filter((book) => readingDates[book.key]).length

  async function updateReadDate(book: LibraryBookEntry, date: string) {
    const nextDates = { ...readingDates }
    if (date) {
      nextDates[book.key] = date
    } else {
      delete nextDates[book.key]
    }

    setSavingReadingDates(true)
    setReadingError(null)
    try {
      const result = await saveBookReadingDates(nextDates)
      setReadingDates(result.dates)
      setReadingError(Object.keys(initialReadingDates.dates).length > 0
        ? clearLegacyReadingDates()
        : null)
    } catch (reason) {
      setReadingError(reason instanceof Error ? reason.message : 'Der Lesestatus konnte nicht gespeichert werden.')
    } finally {
      setSavingReadingDates(false)
    }
  }

  async function copyLibrary(prompt: LibraryPrompt) {
    setCopyError(null)
    setCopied(false)
    try {
      if (!navigator.clipboard) {
        throw new Error('Die Zwischenablage ist in diesem Browser nicht verfügbar.')
      }
      await navigator.clipboard.writeText(createLibraryPrompt(prompt, books, readingDates))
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
            disabled={!library || readingDatesLoading || savingReadingDates}
          >
            {editingReadingDates ? <Check /> : <Pencil />}
            {editingReadingDates ? 'Fertig' : 'Lesestatus bearbeiten'}
          </Button>
          <Button type="button" variant="outline" onClick={() => void loadLibrary()} disabled={loading}>
            {loading ? <LoaderCircle className="animate-spin" /> : <RefreshCw />}
            Aktualisieren
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                disabled={!library || readingDatesLoading || savingReadingDates}
              >
                {copied ? <Check /> : <Clipboard />}
                {copied ? 'Prompt kopiert' : 'Prompt kopieren'}
                <ChevronDown className="h-4 w-4 opacity-70" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-72">
              <DropdownMenuLabel>Prompt auswählen</DropdownMenuLabel>
              <DropdownMenuItem onSelect={() => void copyLibrary({ type: 'library' })}>
                <Sparkles />
                <span>Neue Empfehlungen</span>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void copyLibrary({ type: 'next' })}>
                <BookOpen />
                <span>Was soll ich als Nächstes lesen?</span>
              </DropdownMenuItem>
              {authors.length > 0 || genres.length > 0 ? <DropdownMenuSeparator /> : null}
              {authors.length > 0 ? (
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>
                    <UserRound />
                    <span>Mehr vom selben Autor</span>
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className="max-h-72 overflow-y-auto">
                    {authors.map((author) => (
                      <DropdownMenuItem
                        key={author}
                        onSelect={() => void copyLibrary({ type: 'author', target: author })}
                      >
                        {author}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              ) : null}
              {genres.length > 0 ? (
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>
                    <Tags />
                    <span>Mehr aus diesem Genre</span>
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className="max-h-72 overflow-y-auto">
                    {genres.map((genre) => (
                      <DropdownMenuItem
                        key={genre}
                        onSelect={() => void copyLibrary({ type: 'genre', target: genre })}
                      >
                        {genre}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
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
            {library ? `${error}` : error}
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
        <>
          <div aria-label="Bibliothek sortieren" className="flex items-center gap-1 text-sm" role="group">
            <span className="mr-1 text-muted-foreground">Sortieren nach</span>
            {library.tree ? (
              <button
                type="button"
                aria-pressed={sortMode === 'genre'}
                className={`rounded px-2 py-1 transition-colors hover:bg-muted ${sortMode === 'genre' ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground'}`}
                onClick={() => setSortBy('genre')}
              >
                Genre
              </button>
            ) : null}
            <button
              type="button"
              aria-pressed={sortMode === 'author'}
              className={`rounded px-2 py-1 transition-colors hover:bg-muted ${sortMode === 'author' ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground'}`}
              onClick={() => setSortBy('author')}
            >
              Autor
            </button>
          </div>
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
                          disabled={readingDatesLoading || savingReadingDates}
                          onChange={(event) => void updateReadDate(book, event.target.value)}
                        />
                      ) : readDate ? `Gelesen am ${readDate}` : null}
                    </span>
                  </div>
                )
              })}
            </div>
          </div>
        </>
      ) : null}
    </section>
  )
}

type LibraryPrompt =
  | { type: 'library' }
  | { type: 'next' }
  | { type: 'author' | 'genre'; target: string }

function createLibraryPrompt(
  prompt: LibraryPrompt,
  books: LibraryBookEntry[],
  readingDates: Record<string, string>
): string {
  const contextBooks = prompt.type === 'genre'
    ? books.filter((book) => book.genre === prompt.target)
    : books
  const libraryText = formatNumberedBooks(contextBooks)
  const readBooksText = formatNumberedBooks(contextBooks.filter((book) => readingDates[book.key]))
  const context = prompt.type === 'genre'
    ? `Books I own in the ${JSON.stringify(prompt.target)} genre:
${libraryText || '(none)'}

Books I have already read in this genre (do not suggest these again):
${readBooksText || '(none)'}`
    : `Books I already own:
${libraryText || '(none)'}

Books I have already read (do not suggest these again):
${readBooksText || '(none)'}`
  const outputInstructions = `Recommend only books that are not in my owned list and that I have not already read.
Return each suggestion as a list of copyable strings containing Title, Author, original language, and a brief reason after each. Do not include markdown.`

  if (prompt.type === 'library') {
    return `Suggest new books based on my library and reading history. Include a thoughtful mix of authors and genres.
${outputInstructions}

${context}`
  }

  if (prompt.type === 'next') {
    return `Based on my library and reading history, choose exactly one book I should read next. Consider authors I enjoy, genres I own, and any clear series or reading order. Never assume a reading order when it is uncertain.
${outputInstructions}

${context}`
  }

  if (prompt.type === 'author') {
    return `I want to read another book by ${JSON.stringify(prompt.target)}. Recommend up to ten of this author's books if possible, that I do not own and have not read. If a series or reading order is clear, prioritize the next book in that sequence.
${outputInstructions}

${context}`
  }

  return `I want to read another book in the ${JSON.stringify(prompt.target)} genre. Use only the books I own in this genre below to understand my preferences. Recommend up to ten new books in this genre, taking my reading history into account. Do not suggest any title listed below.
Return each suggestion as a list of copyable strings containing Title, Author, original language, and a brief reason after each. Do not include markdown.

${context}`
}
