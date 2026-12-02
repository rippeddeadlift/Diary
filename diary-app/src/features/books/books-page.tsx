
import { useCallback, useEffect, useState } from 'react'
import { Info, LoaderCircle, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { getBookSortPreview, sortBooks, type BookSortPreview } from '@/api/books'
import { BookLibraryView } from './book-library-view'

export function BooksPage() {
  const [view, setView] = useState<'sorting' | 'library'>('sorting')
  const [sorting, setSorting] = useState(false)
  const [loadingPreview, setLoadingPreview] = useState(true)
  const [preview, setPreview] = useState<BookSortPreview | null>(null)
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [output, setOutput] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const loadPreview = useCallback(async () => {
    setLoadingPreview(true)
    setPreviewError(null)
    try {
      setPreview(await getBookSortPreview())
    } catch (reason) {
      setPreviewError(reason instanceof Error ? reason.message : 'Die Sortiervorschau konnte nicht geladen werden.')
    } finally {
      setLoadingPreview(false)
    }
  }, [])

  useEffect(() => {
    void loadPreview()
  }, [loadPreview])

  async function handleSort() {
    if (!preview) return
    const confirmed = window.confirm(
      `Es werden ${preview.booksToMove} EPUBs von ${preview.sourceFolder} nach ${preview.targetFolder} verschoben. ` +
      `${preview.alreadyExists} vorhandene oder doppelte Titel werden übersprungen. Fortfahren?`
    )
    if (!confirmed) return

    setSorting(true)
    setOutput(null)
    setError(null)
    try {
      const result = await sortBooks()
      setOutput(result.output)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Die Bücher konnten nicht sortiert werden.')
    } finally {
      setSorting(false)
      void loadPreview()
    }
  }

  return (
    <div className="space-y-6">
      <header className="border-b pb-5">
        <div>
          <h1 className="text-2xl font-semibold">Bücher</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {view === 'sorting' ? 'Vorschau des EPUB-Sortierlaufs' : 'Deine Bibliothek als kopierbare Ordnerliste'}
          </p>
        </div>
      </header>

      <nav aria-label="Bücheransicht" className="flex flex-wrap gap-2">
        <Button type="button" variant={view === 'sorting' ? 'default' : 'outline'} onClick={() => setView('sorting')}>
          Sortierung
        </Button>
        <Button type="button" variant={view === 'library' ? 'default' : 'outline'} onClick={() => setView('library')}>
          Bibliothek
        </Button>
      </nav>

      {view === 'library' ? <BookLibraryView /> : null}
      {view === 'sorting' ? (
      <>
      {loadingPreview && !preview ? (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <LoaderCircle className="h-4 w-4 animate-spin" /> Vorschau wird geladen…
        </p>
      ) : null}

      {previewError ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-destructive">{previewError}</p>
          <Button type="button" variant="outline" onClick={() => void loadPreview()} disabled={loadingPreview}>
            Erneut versuchen
          </Button>
        </div>
      ) : null}

      {preview ? (
        <>
          <section aria-label="Sortierübersicht" className="space-y-4">
            <p className="break-all text-xs text-muted-foreground">
              Quelle: {preview.sourceFolder} <span aria-hidden="true">→</span> Ziel: {preview.targetFolder}
            </p>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <SortMetric label="EPUBs gefunden" value={preview.totalBooks} description="Alle EPUB-Dateien, die aktuell im Quellordner liegen." />
              <SortMetric label="Werden verschoben" value={preview.booksToMove} description="Bücher, deren berechneter Zielpfad noch frei ist." />
              <SortMetric label="Schon vorhanden" value={preview.alreadyExists} description="Bücher mit vorhandenem Ziel oder doppeltem Zielnamen; sie werden übersprungen." />
              <SortMetric label="Neue Autorenordner" value={preview.newAuthors.length} description="Autorenordner, die der Sortierer neu anlegen wird." />
              <SortMetric label="Vorhandene Autorenordner" value={preview.existingAuthors.length} description="Bereits vorhandene Autorenordner, in die Bücher einsortiert werden." />
              <SortMetric label="In Reihenordner" value={preview.seriesBooks} description="Zu verschiebende Bücher, die in einen Reihen-Unterordner einsortiert werden." />
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <AuthorList title="Neue Autoren" authors={preview.newAuthors} />
              <AuthorList title="Bereits vorhandene Autoren" authors={preview.existingAuthors} />
            </div>
          </section>

          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => void loadPreview()} disabled={sorting || loadingPreview}>
              {loadingPreview ? <LoaderCircle className="animate-spin" /> : <RefreshCw />}
              Vorschau aktualisieren
            </Button>
            <Button
              type="button"
              onClick={() => void handleSort()}
              disabled={sorting || loadingPreview || preview.booksToMove === 0}
            >
              {sorting ? <LoaderCircle className="animate-spin" /> : null}
              {sorting ? 'Sortiere EPUBs…' : 'EPUBs sortieren'}
            </Button>
          </div>

          {preview.items.length > 0 ? (
            <section aria-label="Buchdetails" className="space-y-2">
              <h2 className="text-lg font-semibold">Einzelne Bücher</h2>
              <div className="max-h-[32rem] overflow-auto rounded-md border">
                <table className="w-full min-w-[980px] text-left text-sm">
                  <thead className="sticky top-0 bg-muted">
                    <tr>
                      <th scope="col" className="p-3">Datei</th>
                      <th scope="col" className="p-3">Titel</th>
                      <th scope="col" className="p-3">Autor</th>
                      <th scope="col" className="p-3">Reihe</th>
                      <th scope="col" className="p-3">Aktion</th>
                      <th scope="col" className="p-3">Zielpfad</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.items.map((item) => (
                      <tr key={item.sourceName} className="border-t align-top">
                        <td className="max-w-56 truncate p-3" title={item.sourceName}>{item.sourceName}</td>
                        <td className="max-w-56 truncate p-3" title={item.title}>{item.title}</td>
                        <td className="p-3">{item.author}</td>
                        <td className="p-3">{item.series ?? '—'}</td>
                        <td className="whitespace-nowrap p-3">
                          {item.skipReason === 'destination_exists'
                            ? 'Zieldatei vorhanden'
                            : item.skipReason === 'duplicate_target'
                              ? 'Doppelter Zielname'
                              : 'Wird verschoben'}
                        </td>
                        <td className="max-w-96 break-all p-3">{item.destination}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ) : (
            <p className="rounded-md border p-4 text-sm text-muted-foreground">Im Quellordner wurden keine EPUB-Dateien gefunden.</p>
          )}
        </>
      ) : null}

      {error ? (
        <pre role="alert" className="whitespace-pre-wrap break-words rounded-md border border-destructive/50 p-4 text-sm text-destructive">
          {error}
        </pre>
      ) : null}
      {output !== null ? (
        <pre aria-label="Sortierergebnis" className="max-h-[28rem] overflow-auto whitespace-pre-wrap break-words rounded-md border bg-muted/40 p-4 text-xs leading-relaxed">
          {output}
        </pre>
      ) : null}
      </>
      ) : null}
    </div>
  )
}

function SortMetric({ label, value, description }: { label: string; value: number; description: string }) {
  return (
    <article
      title={description}
      tabIndex={0}
      className="rounded-md border bg-card p-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <span>{label}</span>
        <Info className="h-4 w-4" aria-hidden="true" />
      </div>
      <div className="mt-2 text-3xl font-semibold tabular-nums">{value}</div>
    </article>
  )
}

function AuthorList({ title, authors }: { title: string; authors: string[] }) {
  return (
    <div className="rounded-md border bg-card p-4">
      <h2 className="font-medium">{title} <span className="text-muted-foreground">({authors.length})</span></h2>
      {authors.length > 0 ? (
        <ul className="mt-2 max-h-36 space-y-1 overflow-auto text-sm text-muted-foreground">
          {authors.map((author) => <li key={author}>{author}</li>)}
        </ul>
      ) : (
        <p className="mt-2 text-sm text-muted-foreground">Keine</p>
      )}
    </div>
  )
}
