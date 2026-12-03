
import { useCallback, useEffect, useState } from 'react'
import { Clipboard, Info, LoaderCircle, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { getBookSortPreview, previewBookSort, sortBooks, type BookSortPreview } from '@/api/books'
import { BookLibraryView } from './book-library-view'

export function BooksPage() {
  const [view, setView] = useState<'sorting' | 'library'>('sorting')
  const [sorting, setSorting] = useState(false)
  const [loadingPreview, setLoadingPreview] = useState(true)
  const [preview, setPreview] = useState<BookSortPreview | null>(null)
  const [genreOverrides, setGenreOverrides] = useState<Record<string, string>>({})
  const [previewError, setPreviewError] = useState<string | null>(null)
  const [output, setOutput] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [aiResponse, setAiResponse] = useState('')
  const [aiIdToSourceName, setAiIdToSourceName] = useState<Record<string, string>>({})
  const [aiGenreSnapshot, setAiGenreSnapshot] = useState<Record<string, string>>({})
  const [aiError, setAiError] = useState<string | null>(null)
  const [aiMessage, setAiMessage] = useState<string | null>(null)
  const [copyingPrompt, setCopyingPrompt] = useState(false)

  const loadPreview = useCallback(async () => {
    setLoadingPreview(true)
    setPreviewError(null)
    setAiError(null)
    setAiMessage(null)
    setAiIdToSourceName({})
    setAiGenreSnapshot({})
    setAiResponse('')
    try {
      const result = await getBookSortPreview()
      setPreview(result)
      setGenreOverrides(Object.fromEntries(result.items.map((item) => [item.sourceName, item.genre ?? ''])))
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
    if (!preview || sorting || loadingPreview) return

    setSorting(true)
    setOutput(null)
    setError(null)
    let transferred = false
    try {
      const checkedPreview = await previewBookSort(genreOverrides)
      setPreview(checkedPreview)
      if (!isBatchReady(checkedPreview)) {
        setError(describeBlockedBatch(checkedPreview))
        return
      }

      const confirmed = window.confirm(
        `Es werden ${checkedPreview.booksToMove} EPUBs nach ${checkedPreview.targetFolder} verschoben. ` +
        `${checkedPreview.alreadyExists} Duplikate werden übersprungen und bleiben im Eingangsordner. Fortfahren?`
      )
      if (!confirmed) return

      const result = await sortBooks(genreOverrides)
      setOutput(result.output)
      transferred = true
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Die Bücher konnten nicht sortiert werden.')
    } finally {
      setSorting(false)
      if (transferred) void loadPreview()
    }
  }

  function setGenre(sourceName: string, value: string) {
    setGenreOverrides((current) => ({ ...current, [sourceName]: value }))
  }

  async function copyAiPrompt() {
    if (!preview) return
    setCopyingPrompt(true)
    setAiError(null)
    setAiMessage(null)
    try {
      if (!navigator.clipboard) {
        throw new Error('Die Zwischenablage ist in diesem Browser nicht verfügbar.')
      }
      const newItems = preview.items.filter((item) => !item.alreadyExists)
      const idToSourceName = Object.fromEntries(
        newItems.map((item, index) => [String(index + 1), item.sourceName])
      )
      await navigator.clipboard.writeText(
        createIncomingGenrePrompt(newItems, genreOverrides, preview.existingGenres)
      )
      setAiIdToSourceName(idToSourceName)
      setAiGenreSnapshot(Object.fromEntries(
        newItems.map((item) => [item.sourceName, genreOverrides[item.sourceName] ?? ''])
      ))
      setAiResponse('')
      setAiMessage(`Prompt für ${newItems.length} neue Bücher kopiert. Die KI-Antwort hier einfügen.`)
    } catch (reason) {
      setAiError(reason instanceof Error ? reason.message : 'Der KI-Prompt konnte nicht kopiert werden.')
    } finally {
      setCopyingPrompt(false)
    }
  }

  function applyAiResponse() {
    setAiError(null)
    setAiMessage(null)
    try {
      if (!preview) throw new Error('Lade zuerst die aktuelle Eingangsvorschau.')
      const assignments = parseIncomingGenreResponse(aiResponse, aiIdToSourceName)
      const changedSincePrompt = Object.values(aiIdToSourceName).some((sourceName) =>
        !preview.items.some((item) => item.sourceName === sourceName)
        || (genreOverrides[sourceName] ?? '') !== aiGenreSnapshot[sourceName]
      )
      if (changedSincePrompt) {
        throw new Error('Die Vorschau oder Genre-Auswahl hat sich geändert. Kopiere einen aktuellen KI-Prompt.')
      }
      const nextGenres = Object.fromEntries(
        Object.entries(assignments).map(([id, genre]) => [aiIdToSourceName[id], genre])
      )
      setGenreOverrides((current) => ({ ...current, ...nextGenres }))
      setAiMessage(`${Object.keys(nextGenres).length} Genre-Zuordnungen übernommen. Der Transfer-Button prüft jetzt den gesamten Stapel.`)
    } catch (reason) {
      setAiError(reason instanceof Error ? reason.message : 'Die KI-Antwort konnte nicht gelesen werden.')
    }
  }

  const genreOptions = [...new Set(preview?.items.flatMap((item) => item.genreCandidates) ?? [])]
    .sort((a, b) => a.localeCompare(b))
  const aiItems = preview?.items.filter((item) => !item.alreadyExists) ?? []

  return (
    <div className="space-y-6">
      <header className="border-b pb-5">
        <div>
          <h1 className="text-2xl font-semibold">Bücher</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {view === 'sorting'
              ? 'Vorschau des EPUB-Sortierlaufs'
              : 'Deine Bibliothek als kopierbare Ordnerliste'}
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
              <SortMetric label="Werden verschoben" value={preview.booksToMove} description="Neue Bücher mit Genre und freiem Zielpfad." />
              <SortMetric label="Duplikate – werden übersprungen" value={preview.alreadyExists} description="Bücher, die bereits in der Bibliothek oder mehrfach im Eingangsordner vorkommen. Sie bleiben im Eingangsordner." />
              <SortMetric label="Ohne Genre – blockieren Stapel" value={preview.skipped} description="Jedes Buch, das importiert werden soll, braucht ein Genre. Ohne Genre startet kein Transfer." />
              <SortMetric label="Neue Autorenordner" value={preview.newAuthors.length} description="Autorenordner, die der Sortierer neu anlegen wird." />
              <SortMetric label="Vorhandene Autorenordner" value={preview.existingAuthors.length} description="Bereits vorhandene Autorenordner, in die Bücher einsortiert werden." />
              <SortMetric label="In Reihenordner" value={preview.seriesBooks} description="Zu verschiebende Bücher, die in einen Reihen-Unterordner einsortiert werden." />
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <AuthorList title="Neue Autoren" authors={preview.newAuthors} />
              <AuthorList title="Bereits vorhandene Autoren" authors={preview.existingAuthors} />
            </div>
          </section>

          <section aria-label="Genre-Zuordnung per KI" className="space-y-3 rounded-md border p-4">
            <div>
              <h2 className="font-medium">Genres für den gesamten Neuzugang festlegen</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Der Prompt enthält nur neue, noch nicht als Duplikat erkannte EPUBs. Die KI soll jedes Buch einem Genre
                zuordnen und für jede ID genau ein Genre zurückgeben. Erkannte Duplikate werden automatisch übersprungen.
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              onClick={() => void copyAiPrompt()}
              disabled={copyingPrompt || aiItems.length === 0 || sorting}
            >
              {copyingPrompt ? <LoaderCircle className="animate-spin" /> : <Clipboard />}
              {copyingPrompt ? 'Kopiere…' : `KI-Prompt für neue Bücher kopieren (${aiItems.length})`}
            </Button>
            <textarea
              aria-label="KI-Antwort mit Genres für neue Bücher"
              className="min-h-36 w-full rounded-md border bg-background p-3 font-mono text-sm"
              placeholder='KI-Antwort hier einfügen, z. B. [{"id":"1","genre":"Fantasy"}]'
              value={aiResponse}
              onChange={(event) => setAiResponse(event.target.value)}
            />
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="button"
                variant="outline"
                onClick={applyAiResponse}
                disabled={!aiResponse.trim() || Object.keys(aiIdToSourceName).length === 0 || sorting}
              >
                KI-Zuordnungen übernehmen
              </Button>
              {aiMessage ? <p role="status" className="text-sm text-muted-foreground">{aiMessage}</p> : null}
              {aiError ? <p role="alert" className="text-sm text-destructive">{aiError}</p> : null}
            </div>
          </section>

          <datalist id="incoming-book-genre-options">
            {genreOptions.map((genre) => <option key={genre} value={genre} />)}
          </datalist>
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => void loadPreview()} disabled={sorting || loadingPreview}>
              {loadingPreview ? <LoaderCircle className="animate-spin" /> : <RefreshCw />}
              Vorschau aktualisieren
            </Button>
            <Button
              type="button"
              onClick={() => void handleSort()}
              disabled={sorting || loadingPreview || preview.totalBooks === 0}
            >
              {sorting ? <LoaderCircle className="animate-spin" /> : null}
              {sorting ? 'Transferiere Stapel…' : 'Gesamten Stapel transferieren'}
            </Button>
          </div>
          <p className="text-sm text-muted-foreground">
          Der Transfer-Button prüft die aktuellen Genres automatisch. Bücher ohne Genre blockieren den Transfer; Duplikate werden übersprungen.
          </p>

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
                      <th scope="col" className="p-3">Genre (Pflicht)</th>
                      <th scope="col" className="p-3">Metadaten-Vorschläge</th>
                      <th scope="col" className="p-3">Reihe</th>
                      <th scope="col" className="p-3">Status</th>
                      <th scope="col" className="p-3">Zielpfad</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.items.map((item) => (
                      <tr key={item.sourceName} className="border-t align-top">
                        <td className="max-w-56 truncate p-3" title={item.sourceName}>{item.sourceName}</td>
                        <td className="max-w-56 truncate p-3" title={item.title}>{item.title}</td>
                        <td className="p-3">{item.author}</td>
                        <td className="p-3">
                          <input
                            aria-label={`Genre für ${item.title}`}
                            className="w-48 rounded-md border bg-background px-2 py-1"
                            list="incoming-book-genre-options"
                            value={genreOverrides[item.sourceName] ?? ''}
                            onChange={(event) => setGenre(item.sourceName, event.target.value)}
                          />
                        </td>
                        <td className="p-3">{item.genreCandidates.join(', ') || 'Keine'}</td>
                        <td className="p-3">{item.series ?? '—'}</td>
                        <td className="whitespace-nowrap p-3">
                          {item.skipReason === 'genre_not_selected'
                            ? 'Genre fehlt – Stapel blockiert'
                            : item.skipReason === 'destination_exists'
                            ? 'Duplikat in Bibliothek – wird übersprungen'
                            : item.skipReason === 'duplicate_target'
                              ? 'Duplikat im Stapel – wird übersprungen'
                              : 'Wird verschoben'}
                          {item.conflictPath ? <span className="block whitespace-normal break-all text-xs text-muted-foreground">Vorhanden: {item.conflictPath}</span> : null}
                          {item.conflictSource ? <span className="block whitespace-normal text-xs text-muted-foreground">Doppelt zu: {item.conflictSource}</span> : null}
                        </td>
                        <td className="max-w-96 break-all p-3">{item.destination ?? '—'}</td>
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

function isBatchReady(preview: BookSortPreview): boolean {
  return preview.totalBooks > 0
    && preview.skipped === 0
    && preview.booksToMove + preview.alreadyExists === preview.totalBooks
}

function describeBlockedBatch(preview: BookSortPreview): string {
  const unclassified = preview.items
    .filter((item) => item.skipReason === 'genre_not_selected')
    .map((item) => `- ${item.title} — ${item.author}`)
  const details = unclassified.length > 0 ? `\nBücher ohne Genre:\n${unclassified.join('\n')}` : ''
  return `Transfer abgebrochen: ${preview.skipped} Buch/Bücher ohne Genre. Es wurde nichts verschoben.${details}`
}

function createIncomingGenrePrompt(
  items: BookSortPreview['items'],
  currentGenres: Record<string, string>,
  existingGenres: string[]
): string {
  const books = {
    existingGenres,
    incomingBooks: items.map((item, index) => ({
      id: String(index + 1),
      title: item.title,
      author: item.author,
      series: item.series,
      currentGenre: currentGenres[item.sourceName] || null,
      metadataGenreSuggestions: item.genreCandidates,
    })),
  }
  return [
    'Classify every incoming book into exactly one concise primary genre. Prefer an existingGenres label when it fits; use metadataGenreSuggestions when appropriate, use consistent genre names across this batch, and correct currentGenre if it is wrong. Propose a new genre only when none of the existing genres fit. Do not skip any book.',
    'Return exactly one result for every id in a JSON array with this shape, preserving each id: [{"id":"1","genre":"Fantasy"}]. Do not include markdown, extra text, SKIP, or empty genres.',
    JSON.stringify(books, null, 2),
  ].join('\n\n')
}

function parseIncomingGenreResponse(response: string, idToSourceName: Record<string, string>): Record<string, string> {
  const ids = Object.keys(idToSourceName)
  if (ids.length === 0) {
    throw new Error('Kopiere zuerst den KI-Prompt, damit die Buch-IDs zugeordnet werden können.')
  }

  const trimmed = response.trim()
  const fencedMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
  let parsed: unknown
  try {
    parsed = JSON.parse(fencedMatch ? fencedMatch[1] : trimmed)
  } catch {
    throw new Error('Die Antwort ist kein gültiges JSON-Array. Bitte kopiere nur die JSON-Zuordnung hinein.')
  }
  if (!Array.isArray(parsed)) {
    throw new Error('Erwartet wird ein JSON-Array mit einer Genre-Zuordnung für jedes Buch.')
  }

  const assignments: Record<string, string> = {}
  parsed.forEach((value, index) => {
    if (!isRecord(value)) {
      throw new Error(`Eintrag ${index + 1} muss ein Objekt mit id und genre sein.`)
    }
    const id = typeof value.id === 'string' || typeof value.id === 'number' ? String(value.id) : ''
    if (!Object.prototype.hasOwnProperty.call(idToSourceName, id)) {
      throw new Error(`Unbekannte Buch-ID "${id}" in der KI-Antwort.`)
    }
    if (Object.prototype.hasOwnProperty.call(assignments, id)) {
      throw new Error(`Buch-ID "${id}" kommt mehrfach in der KI-Antwort vor.`)
    }
    if (typeof value.genre !== 'string' || !value.genre.trim() || /^(skip|unsure)$/i.test(value.genre.trim())) {
      throw new Error(`Für Buch-ID "${id}" ist ein bestätigtes Genre erforderlich; SKIP ist nicht erlaubt.`)
    }
    assignments[id] = value.genre.trim()
  })

  const missingIds = ids.filter((id) => !Object.prototype.hasOwnProperty.call(assignments, id))
  if (missingIds.length > 0) {
    throw new Error(`Die KI-Antwort lässt ${missingIds.length} Buch-Zuordnung(en) aus. Der Stapel bleibt unverändert.`)
  }
  return assignments
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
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
