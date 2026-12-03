import { isSavedLibrary, type SavedLibrary } from './book-library-model'

type CacheReadResult = { saved: SavedLibrary | null; error: string | null }
type ReadingDatesResult = { dates: Record<string, string>; error: string | null }

const LIBRARY_CACHE_KEY = 'diary.books.library.v1'
const READING_DATES_KEY = 'diary.books.reading.v1'

export function readSavedLibrary(): CacheReadResult {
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

export function saveLibrarySnapshot(library: SavedLibrary): string | null {
  try {
    window.localStorage.setItem(LIBRARY_CACHE_KEY, JSON.stringify(library))
    return null
  } catch (reason) {
    return reason instanceof Error
      ? `Die Bibliothek konnte nicht lokal gespeichert werden: ${reason.message}`
      : 'Die Bibliothek konnte nicht lokal gespeichert werden.'
  }
}

export function readReadingDates(): ReadingDatesResult {
  try {
    const raw = window.localStorage.getItem(READING_DATES_KEY)
    if (!raw) return { dates: {}, error: null }

    let value: unknown
    try {
      value = JSON.parse(raw)
    } catch {
      window.localStorage.removeItem(READING_DATES_KEY)
      return { dates: {}, error: 'Der lokal gespeicherte Lesestatus war ungültig und wurde verworfen.' }
    }

    if (!isReadingDates(value)) {
      window.localStorage.removeItem(READING_DATES_KEY)
      return { dates: {}, error: 'Der lokal gespeicherte Lesestatus war ungültig und wurde verworfen.' }
    }
    return { dates: value, error: null }
  } catch (reason) {
    return {
      dates: {},
      error: reason instanceof Error
        ? `Der lokale Lesestatus ist nicht verfügbar: ${reason.message}`
        : 'Der lokale Lesestatus ist nicht verfügbar.',
    }
  }
}

export function saveReadingDates(dates: Record<string, string>): string | null {
  try {
    window.localStorage.setItem(READING_DATES_KEY, JSON.stringify(dates))
    return null
  } catch (reason) {
    return reason instanceof Error
      ? `Der Lesestatus konnte nicht lokal gespeichert werden: ${reason.message}`
      : 'Der Lesestatus konnte nicht lokal gespeichert werden.'
  }
}

function isReadingDates(value: unknown): value is Record<string, string> {
  return isRecord(value)
    && Object.values(value).every((date) => {
      if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false
      const parsed = new Date(`${date}T00:00:00.000Z`)
      return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date
    })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}
