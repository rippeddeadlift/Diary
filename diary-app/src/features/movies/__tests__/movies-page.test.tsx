import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { listMovies, openMovie } from '@/api/movies'
import { MoviesPage } from '../movies-page'

vi.mock('@/api/movies', () => ({
  listMovies: vi.fn(),
  openMovie: vi.fn(),
  pickMovieFolder: vi.fn(),
  setMovieFolder: vi.fn(),
}))

describe('MoviesPage', () => {
  beforeEach(() => {
    vi.mocked(listMovies).mockResolvedValue({
      folder: 'D:\\Movies',
      count: 1,
      items: [{
        path: 'D:\\Movies\\Arrival.mp4',
        title: 'Arrival',
        url: '/api/movies/stream/arrival',
        posterUrl: '/api/movies/poster/arrival',
      }],
    })
    vi.mocked(openMovie).mockResolvedValue(undefined)
  })

  afterEach(cleanup)

  it('lists movies and opens the selected movie in the local player', async () => {
    render(<MoviesPage />)

    expect(await screen.findByText('1 Filme')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Im lokalen Player abspielen: Arrival' }))

    await waitFor(() => expect(openMovie).toHaveBeenCalledWith('D:\\Movies\\Arrival.mp4'))
  })
})
