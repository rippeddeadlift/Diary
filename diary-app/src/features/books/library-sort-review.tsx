import { useCallback, useEffect, useMemo, useState } from 'react'
import { LoaderCircle, RefreshCw } from 'lucide-react'
import {
  getLibrarySortPreview,
  previewLibrarySort,
  sortLibrary,
  type LibrarySortPreview,
} from '@/api/books'
import { Button } from '@/components/ui/button'

export function LibrarySortReview() {
  const [preview, setPreview] = useState<LibrarySortPreview | null>(null)
  const [genreOverrides, setGenreOverrides] = useState<Record<string, string>>({})
  const [loading, setLoading] = useState(true)
  const [updating, setUpdating] = useState(false)
  const [sorting, setSorting] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [output, setOutput] = useState<string | null>(null)
  const [aiResponse, setAiResponse] = useState('')
  const [aiIdToPath, setAiIdToPath] = useState<Record<string, string>>({})
  const [aiGenreSnapshot, setAiGenreSnapshot] = useState<Record<string, string>>({})
  const [aiError, setAiError] = useState<string | null>(null)
  const [aiMessage, setAiMessage] = useState<string | null>(null)
  const [copyingPrompt, setCopyingPrompt] = useState(false)

  const loadPreview = useCallback(async () => {
    setLoading(true)
    setError(null)
    setAiError(null)
    setAiMessage(null)
    setAiIdToPath({})
    setAiGenreSnapshot({})
    setAiResponse('')
    try {
      const result = await getLibrarySortPreview()
      setPreview(result)
      setGenreOverrides(Object.fromEntries(result.items.map((item) => [item.relativePath, item.genre ?? ''])))
      setDirty(false)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Die Sortiervorschau konnte nicht geladen werden.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void loadPreview()
  }, [loadPreview])

  const genreOptions = useMemo(
    () => [...new Set([
      ...(preview?.genres ?? []),
      ...(preview?.items.flatMap((item) => item.genreCandidates) ?? []),
    ])].sort((a, b) => a.localeCompare(b)),
    [preview]
  )
  const aiItems = preview?.items ?? []

  async function updatePreview() {
    setUpdating(true)
    setError(null)
    try {
      setPreview(await previewLibrarySort(genreOverrides))
      setDirty(false)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Die Sortiervorschau konnte nicht aktualisiert werden.')
    } finally {
      setUpdating(false)
    }
  }

  async function handleSort() {
    if (!preview || dirty || (preview.booksToMove === 0 && preview.emptyDirectoriesToRemove === 0)) return
    const confirmed = window.confirm(
      `Es werden ${preview.booksToMove} EPUBs innerhalb von ${preview.sourceFolder} verschoben. ` +
      `${preview.skipped} Bücher ohne ausgewähltes Genre bleiben an ihrem Ort. ` +
      `${preview.emptyDirectoriesToRemove} leere Ordner werden entfernt. Fortfahren?`
    )
    if (!confirmed) return

    setSorting(true)
    setError(null)
    setOutput(null)
    try {
      const result = await sortLibrary(genreOverrides)
      setOutput(result.output)
      await loadPreview()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Die EPUB-Bibliothek konnte nicht sortiert werden.')
    } finally {
      setSorting(false)
    }
  }

  function setGenre(relativePath: string, value: string) {
    setGenreOverrides((current) => ({ ...current, [relativePath]: value }))
    setDirty(true)
  }

  async function copyAiPrompt() {
    setCopyingPrompt(true)
    setAiError(null)
    setAiMessage(null)
    try {
      if (!navigator.clipboard) {
        throw new Error('Die Zwischenablage ist in diesem Browser nicht verfügbar.')
      }
      const idToPath = Object.fromEntries(aiItems.map((item, index) => [String(index + 1), item.relativePath]))
      const prompt = createAiGenrePrompt(aiItems, genreOverrides)
      await navigator.clipboard.writeText(prompt)
      setAiIdToPath(idToPath)
      setAiGenreSnapshot(Object.fromEntries(aiItems.map((item) => [item.relativePath, genreOverrides[item.relativePath] ?? ''])))
      setAiResponse('')
      setAiMessage(`${aiItems.length} Bücher kopiert. Füge die KI-Antwort unten ein.`)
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
      const assignments = parseAiGenreResponse(aiResponse, aiIdToPath)
      if (Object.keys(assignments).length === 0) {
        setAiMessage('Keine Genre-Zuordnungen übernommen; „SKIP“ lässt das aktuelle Genre unverändert.')
        return
      }
      const newAssignments = Object.fromEntries(
        Object.entries(assignments).filter(([path]) => (genreOverrides[path] ?? '') === aiGenreSnapshot[path])
      )
      if (Object.keys(newAssignments).length === 0) {
        throw new Error('Seit dem Kopieren wurde jedes Buch manuell geändert; kopiere einen aktuellen Prompt.')
      }
      setGenreOverrides((current) => ({ ...current, ...newAssignments }))
      setDirty(true)
      setAiMessage(`${Object.keys(newAssignments).length} Genre-Zuordnungen übernommen. Prüfe danach die Vorschau.`)
    } catch (reason) {
      setAiError(reason instanceof Error ? reason.message : 'Die KI-Antwort konnte nicht gelesen werden.')
    }
  }

  return (
    <section aria-label="Bibliothek nach Genre sortieren" className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold">Genre für jedes Buch prüfen</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Die Vorschläge stammen aus EPUB-Metadaten. Wähle ein Genre aus der Liste oder gib ein eigenes ein.
          Ein leeres Feld überspringt das Buch. Reihen bleiben als Unterordner erhalten.
        </p>
      </div>

      {loading && !preview ? (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <LoaderCircle className="h-4 w-4 animate-spin" /> Bibliothek wird geprüft…
        </p>
      ) : null}
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}

      {preview ? (
        <>
          <p className="break-all text-xs text-muted-foreground">Bibliothek: {preview.sourceFolder}</p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Metric label="EPUBs" value={preview.totalBooks} />
            <Metric label="Werden verschoben" value={preview.booksToMove} />
            <Metric label="Ohne Genre / übersprungen" value={preview.skipped} />
            <Metric label="Zielkonflikte" value={preview.conflicts} />
            <Metric label="Leere Ordner zum Entfernen" value={preview.emptyDirectoriesToRemove} />
          </div>

          <section aria-label="Genre-Zuordnung per KI" className="space-y-3 rounded-md border p-4">
            <div>
              <h3 className="font-medium">Genres mit KI vorschlagen lassen</h3>
              <p className="mt-1 text-sm text-muted-foreground">
                Kopiert werden alle {aiItems.length} Bücher mit Titel, Autor, aktuellen Genres und Metadaten-Hinweisen –
                keine EPUB-Dateien oder lokalen Pfade. Lass die KI JSON zurückgeben und füge es hier ein.
                „SKIP“ lässt ein Buch unverändert.
              </p>
            </div>
            <Button
              type="button"
              variant="outline"
              onClick={() => void copyAiPrompt()}
              disabled={copyingPrompt || aiItems.length === 0 || updating || sorting}
            >
              {copyingPrompt ? <LoaderCircle className="animate-spin" /> : null}
              {copyingPrompt ? 'Kopiere…' : `Prompt für alle Bücher kopieren (${aiItems.length})`}
            </Button>
            <textarea
              aria-label="KI-Antwort mit Genre-Zuordnungen"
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
                disabled={!aiResponse.trim() || Object.keys(aiIdToPath).length === 0 || updating || sorting}
              >
                KI-Zuordnungen übernehmen
              </Button>
              {aiMessage ? <p role="status" className="text-sm text-muted-foreground">{aiMessage}</p> : null}
              {aiError ? <p role="alert" className="text-sm text-destructive">{aiError}</p> : null}
            </div>
          </section>

          <datalist id="book-genre-options">
            {genreOptions.map((genre) => <option key={genre} value={genre} />)}
          </datalist>

          <div className="max-h-[36rem] overflow-auto rounded-md border">
            <table className="w-full min-w-[1050px] text-left text-sm">
              <thead className="sticky top-0 bg-muted">
                <tr>
                  <th scope="col" className="p-3">Aktueller Pfad</th>
                  <th scope="col" className="p-3">Titel</th>
                  <th scope="col" className="p-3">Autor</th>
                  <th scope="col" className="p-3">Metadaten-Vorschläge</th>
                  <th scope="col" className="p-3">Genre (leer = überspringen)</th>
                  <th scope="col" className="p-3">Zielpfad / Status</th>
                </tr>
              </thead>
              <tbody>
                {preview.items.map((item) => (
                  <tr key={item.relativePath} className="border-t align-top">
                    <td className="max-w-64 break-all p-3">{item.relativePath}</td>
                    <td className="max-w-56 truncate p-3" title={item.title}>{item.title}</td>
                    <td className="p-3">{item.author}</td>
                    <td className="max-w-56 p-3">{item.genreCandidates.join(', ') || 'Keine'}</td>
                    <td className="p-3">
                      <input
                        aria-label={`Genre für ${item.title}`}
                        className="w-56 rounded-md border bg-background px-2 py-1"
                        list="book-genre-options"
                        value={genreOverrides[item.relativePath] ?? ''}
                        onChange={(event) => setGenre(item.relativePath, event.target.value)}
                      />
                    </td>
                    <td className="max-w-96 break-all p-3">
                      {item.destination ?? 'Wird übersprungen – kein Genre ausgewählt'}
                      {item.skipReason === 'already_sorted' ? ' (bereits sortiert)' : null}
                      {item.skipReason === 'destination_exists' || item.skipReason === 'duplicate_target'
                        ? ' (Zielkonflikt)' : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => void loadPreview()} disabled={loading || updating || sorting}>
              {loading ? <LoaderCircle className="animate-spin" /> : <RefreshCw />}
              Vorschau neu laden
            </Button>
            <Button type="button" variant="outline" onClick={() => void updatePreview()} disabled={!dirty || updating || sorting}>
              {updating ? <LoaderCircle className="animate-spin" /> : null}
              Genre-Auswahl prüfen
            </Button>
            <Button
              type="button"
              onClick={() => void handleSort()}
              disabled={dirty || sorting || updating || (preview.booksToMove === 0 && preview.emptyDirectoriesToRemove === 0)}
            >
              {sorting ? <LoaderCircle className="animate-spin" /> : null}
              {sorting ? 'Sortiere Bibliothek…' : 'Bibliothek sortieren'}
            </Button>
          </div>
          {dirty ? (
            <p role="status" className="text-sm text-muted-foreground">
              Aktualisiere die Vorschau, um Zielpfade und Konflikte für deine Genre-Auswahl zu prüfen.
            </p>
          ) : null}
        </>
      ) : null}

      {output !== null ? (
        <pre aria-label="Sortierergebnis" className="max-h-[28rem] overflow-auto whitespace-pre-wrap break-words rounded-md border bg-muted/40 p-4 text-xs leading-relaxed">
          {output}
        </pre>
      ) : null}
    </section>
  )
}

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <article className="rounded-md border bg-card p-4">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="mt-2 text-3xl font-semibold tabular-nums">{value}</p>
    </article>
  )
}

function createAiGenrePrompt(items: LibrarySortPreview['items'], currentGenres: Record<string, string>): string {
  const books = items.map((item, index) => ({
    id: String(index + 1),
    title: item.title,
    author: item.author,
    currentGenre: currentGenres[item.relativePath] || null,
    metadataGenreSuggestions: item.genreCandidates,
  }))
  return [
    'Assign one primary genre to every book. Review currentGenre and metadataGenreSuggestions, and correct the current genre if it is wrong. Use a short, consistent genre name. If you cannot classify a book, set its genre to "SKIP".',
    'Return one result for every id in a JSON array with this exact shape, keeping each id unchanged: [{"id":"1","genre":"Fantasy"}]. Do not include markdown or extra text.',
    JSON.stringify(books, null, 2),
  ].join('\n\n')
}

function parseAiGenreResponse(response: string, idToPath: Record<string, string>): Record<string, string> {
  if (Object.keys(idToPath).length === 0) {
    throw new Error('Kopiere zuerst den Prompt, damit die Buch-IDs zugeordnet werden können.')
  }

  const trimmed = response.trim()
  const fencedMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i)
  const json = fencedMatch ? fencedMatch[1] : trimmed
  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch {
    throw new Error('Die Antwort ist kein gültiges JSON-Array. Bitte kopiere nur die JSON-Zuordnung hinein.')
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error('Erwartet wird ein nicht leeres JSON-Array mit id und genre.')
  }

  const assignments: Record<string, string> = {}
  const seenIds = new Set<string>()
  parsed.forEach((value, index) => {
    if (!isRecord(value)) {
      throw new Error(`Eintrag ${index + 1} muss ein Objekt mit id und genre sein.`)
    }
    const id = typeof value.id === 'string' || typeof value.id === 'number' ? String(value.id) : ''
    const path = idToPath[id]
    if (!path) {
      throw new Error(`Unbekannte Buch-ID "${id}" in der KI-Antwort.`)
    }
    if (seenIds.has(id)) {
      throw new Error(`Buch-ID "${id}" kommt mehrfach in der KI-Antwort vor.`)
    }
    if (typeof value.genre !== 'string') {
      throw new Error(`Für Buch-ID "${id}" fehlt ein Genre als Text.`)
    }
    seenIds.add(id)
    const genre = value.genre.trim()
    if (!/^(skip|unsure)$/i.test(genre)) {
      assignments[path] = genre
    }
  })
  return assignments
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
