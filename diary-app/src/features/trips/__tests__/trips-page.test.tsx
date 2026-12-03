import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TripsPage } from '../TripsPage'

const trips = [
  {
    id: 'cycling-trip',
    path: 'cycling-trip',
    meta: {
      id: 'cycling-trip',
      title: 'Cycling by the lake',
      date: '2024-06-12',
      tags: ['cycling'],
      distanceKm: 24,
    },
  },
  {
    id: 'hiking-trip',
    path: 'hiking-trip',
    meta: {
      id: 'hiking-trip',
      title: 'Forest hike',
      date: '2024-05-04',
      tags: ['hiking'],
    },
  },
]

describe('TripsPage', () => {
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('lists trips and filters them by activity', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => trips,
    })
    vi.stubGlobal('fetch', fetchMock)

    render(<TripsPage />)

    expect(await screen.findByText('Cycling by the lake')).toBeInTheDocument()
    expect(screen.getByText('Forest hike')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'cycling' }))

    expect(screen.getByText('Cycling by the lake')).toBeInTheDocument()
    expect(screen.queryByText('Forest hike')).not.toBeInTheDocument()
  })
})
