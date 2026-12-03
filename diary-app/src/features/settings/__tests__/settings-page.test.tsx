import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getMediaDirectory } from '@/api/settings'
import { getLatestBackup } from '@/api/backup'
import { SettingsPage } from '../settings-page'

vi.mock('@/api/settings', () => ({
  getMediaDirectory: vi.fn(),
  pickMediaDirectory: vi.fn(),
}))
vi.mock('@/api/backup', () => ({
  getBackupExportStatus: vi.fn(),
  getLatestBackup: vi.fn(),
  importBackup: vi.fn(),
  saveBackupToMedia: vi.fn(),
  startBackupExport: vi.fn(),
}))

describe('SettingsPage', () => {
  beforeEach(() => {
    vi.mocked(getMediaDirectory).mockResolvedValue({
      path: 'D:\\DiaryMedia',
      activePath: 'D:\\DiaryMedia',
      restartRequired: false,
    })
    vi.mocked(getLatestBackup).mockResolvedValue({
      valid: false,
      createdAt: null,
      filename: null,
    })
  })

  afterEach(cleanup)

  it('shows the active media directory and backup status', async () => {
    render(<SettingsPage />)

    expect(await screen.findByText('D:\\DiaryMedia')).toBeInTheDocument()
    expect(screen.getByText('Kein gültiges Backup gefunden.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Medienordner wählen' })).toBeEnabled()
    expect(getMediaDirectory).toHaveBeenCalledOnce()
    expect(getLatestBackup).toHaveBeenCalledOnce()
  })
})
