import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GalleryItem } from '@/types/photos'
import { PhotosPage } from '../photos-page'
import { useGallery } from '../hooks/useGallery'

vi.mock('../hooks/useGallery', () => ({ useGallery: vi.fn() }))
vi.mock('../hooks/useBulkSelection', () => ({
  useBulkSelection: () => ({
    selectionMode: false,
    selectedPaths: new Set<string>(),
    toggleSelected: vi.fn(),
    clearSelected: vi.fn(),
    selectAllFiltered: vi.fn(),
  }),
}))
vi.mock('../hooks/useBulkTagging', () => ({
  useBulkTagging: () => ({
    busy: false,
    error: null,
    bulkStateOf: vi.fn(),
    toggleBulk: vi.fn(),
  }),
}))
vi.mock('../components/PhotoUploadCard', () => ({ PhotoUploadCard: () => null }))
vi.mock('../components/PhotoViewerDialog', () => ({ PhotoViewerDialog: () => null }))
vi.mock('../components/SelectionBar', () => ({ SelectionBar: () => null }))
vi.mock('../components/BulkTagDialog', () => ({ BulkTagDialog: () => null }))
vi.mock('../components/GalleryGrid', () => ({
  GalleryGrid: ({ items }: { items: GalleryItem[] }) => (
    <ul aria-label="Test gallery">
      {items.map((item) => <li key={item.path}>{item.path}</li>)}
    </ul>
  ),
}))

const galleryItems: GalleryItem[] = [
  {
    path: 'photos/family.jpg',
    url: '/media/photos/family.jpg',
    hasSidecar: true,
    people: ['ivan'],
    tags: ['family'],
    location: { lat: 50, lon: 10 },
  },
  {
    path: 'photos/forest.jpg',
    url: '/media/photos/forest.jpg',
    hasSidecar: true,
    people: [],
    tags: ['nature'],
  },
]

describe('PhotosPage', () => {
  beforeEach(() => {
    vi.mocked(useGallery).mockReturnValue({
      items: galleryItems,
      total: galleryItems.length,
      loading: false,
      loadingMore: false,
      error: null,
      reload: vi.fn(),
    })
  })

  afterEach(cleanup)

  it('shows gallery items and filters them by tag', () => {
    render(<PhotosPage />)

    expect(screen.getByText('2 Fotos und Videos')).toBeInTheDocument()
    expect(screen.getByText('photos/family.jpg')).toBeInTheDocument()
    expect(screen.getByText('photos/forest.jpg')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Filter' }))
    fireEvent.click(screen.getByRole('button', { name: 'family' }))

    expect(screen.getByText('1 Fotos und Videos')).toBeInTheDocument()
    expect(screen.getByText('photos/family.jpg')).toBeInTheDocument()
    expect(screen.queryByText('photos/forest.jpg')).not.toBeInTheDocument()
  })
})
