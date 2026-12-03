import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadExerciseRows } from '@/api/fitness'
import { getTodayISO } from '@/data/setsCsv'
import { FitnessPage } from '../fitness-page'

vi.mock('@/api/fitness', () => ({ loadExerciseRows: vi.fn() }))
vi.mock('../components/LogCard', () => ({ LogCard: () => null }))

describe('FitnessPage', () => {
  beforeEach(() => {
    vi.mocked(loadExerciseRows).mockImplementation(async (exercise) => [
      { date: getTodayISO(), sets: exercise === 'dips' ? [5, 4] : [3, 2], total: exercise === 'dips' ? 9 : 5 },
    ])
  })

  afterEach(cleanup)

  it('loads exercise totals and opens the selected exercise history', async () => {
    render(<FitnessPage />)

    expect(await screen.findByText('9')).toBeInTheDocument()
    expect(screen.getByText('5', { selector: 'div' })).toBeInTheDocument()
    expect(loadExerciseRows).toHaveBeenCalledWith('dips')
    expect(loadExerciseRows).toHaveBeenCalledWith('pullups')

    fireEvent.click(screen.getByRole('button', { name: /Dips/ }))
    expect(await screen.findByText('Verlauf')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '← zurück' })).toBeInTheDocument()
  })
})
