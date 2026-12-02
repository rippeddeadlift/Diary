import { useCallback, useEffect, useState } from 'react'
import { Check, Clipboard, LoaderCircle, RefreshCw } from 'lucide-react'
import { getBookLibrary, type BookLibrary, type BookLibraryAuthor } from '@/api/books'
import { Button } from '@/components/ui/button'

export function BookLibraryView() {
  const [library, setLibrary] = useState<BookLibrary | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [copyError, setCopyError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  const loadLibrary = useCallback(async () => {
    setLoading(true)
    setError(null)
    setCopyError(null)
    setCopied(false)
    try {
      setLibrary(await getBookLibrary())
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Die Bücherbibliothek konnte nicht geladen werden.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadLibrary()
  }, [loadLibrary])

  const libraryText = library ? formatLibraryTree(library.root, library.authors) : ''
  const copyText = library
    ? `Hey, welche Autoren oder Bücher könntest du mir empfehlen? Hier sind alle Autoren und Bücher aus meiner Bibliothek:\n\n${libraryText}`
    : ''
  const authorCount = library
    ? new Set(library.authors.map((author) => author.name.trim().toLocaleLowerCase())).size
    : null
  const bookCount = library?.authors.reduce(
    (total, author) => total + author.books.length + author.series.reduce((seriesTotal, series) => seriesTotal + series.books.length, 0),
    0
  )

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
          <h2 className="text-lg font-semibold">Autoren und Bücher</h2>
          {authorCount !== null && bookCount !== undefined ? (
            <p aria-label="Bibliotheksstatistik" className="mt-1 text-sm text-muted-foreground">
              {authorCount} verschiedene Autoren · {bookCount} Bücher
            </p>
          ) : null}
        </div>
        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={() => void loadLibrary()} disabled={loading}>
            {loading ? <LoaderCircle className="animate-spin" /> : <RefreshCw />}
            Aktualisieren
          </Button>
          <Button type="button" onClick={() => void copyLibrary()} disabled={!library || loading}>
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
      {error ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-destructive">{error}</p>
          <Button type="button" variant="outline" onClick={() => void loadLibrary()} disabled={loading}>
            Erneut versuchen
          </Button>
        </div>
      ) : null}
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

function formatLibraryTree(root: string, authors: BookLibraryAuthor[]) {
  const lines = [root]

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
