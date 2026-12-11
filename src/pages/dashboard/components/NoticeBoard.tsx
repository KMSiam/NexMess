import { useState } from 'react'
import { Megaphone, Send, Pin, Plus } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { DashboardNotice } from '../../../hooks/useDashboardData'

interface NoticeBoardProps {
  notice: DashboardNotice | null
  isManager: boolean
  showForm: boolean
  onSaveNotice: (text: string) => Promise<void>
  onDismissNotice: () => Promise<void>
  onCloseForm: () => void
}

export default function NoticeBoard({
  notice,
  isManager,
  onSaveNotice,
  onDismissNotice,
}: Omit<NoticeBoardProps, 'showForm' | 'onCloseForm'>) {
  const { t } = useTranslation()
  const [showInput, setShowInput] = useState(false)
  const [noticeText, setNoticeText] = useState(notice?.message || '')
  const [loading, setLoading] = useState(false)

  const handleSave = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!noticeText.trim() || loading) return
    setLoading(true)
    try {
      await onSaveNotice(noticeText.trim())
      setNoticeText('')
      setShowInput(false)
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="nex-card flex h-full min-h-[160px] flex-col justify-between p-5">
      <div>
        <div className="mb-3 flex shrink-0 items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Pin className="text-nex-secondary h-4 w-4 shrink-0 rotate-45" />
            <h2 className="text-nex-text text-xs font-bold tracking-wider uppercase">
              {t('dashboard.noticeBoard')}
            </h2>
          </div>
          {isManager && !showInput && (
            <button
              onClick={() => {
                setShowInput(true)
                setNoticeText(notice?.message || '')
              }}
              className="text-nex-primary-ink flex items-center gap-1 text-[10px] font-bold tracking-wider uppercase hover:underline"
            >
              <Plus className="h-3 w-3" /> {notice ? t('dashboard.editNotice') : t('dashboard.postNotice')}
            </button>
          )}
        </div>

        {/* Input Form for managers */}
        {showInput && isManager ? (
          <form onSubmit={handleSave} className="animate-slide-up mt-2 space-y-2.5">
            <input
              type="text"
              value={noticeText}
              onChange={(e) => setNoticeText(e.target.value)}
              disabled={loading}
              className="nex-input w-full px-3 py-2 text-sm disabled:opacity-50"
              placeholder={t('dashboard.noticePlaceholder')}
              maxLength={200}
              required
              autoFocus
            />
            <div className="flex gap-2">
              <button
                type="submit"
                disabled={loading || !noticeText.trim()}
                className="nex-btn-primary flex items-center gap-1 px-3 py-1.5 text-xs disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" /> {t('common.save')}
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={() => setShowInput(false)}
                className="nex-btn-secondary px-3 py-1.5 text-xs disabled:opacity-50"
              >
                {t('common.cancel')}
              </button>
              {notice && (
                <button
                  type="button"
                  disabled={loading}
                  onClick={async () => {
                    if (loading) return
                    setLoading(true)
                    try {
                      await onDismissNotice()
                      setShowInput(false)
                    } finally {
                      setLoading(false)
                    }
                  }}
                  className="nex-btn-secondary border-nex-danger/25 !text-nex-danger hover:!bg-nex-danger-light ml-auto px-3 py-1.5 text-xs disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {t('common.delete')}
                </button>
              )}
            </div>
          </form>
        ) : notice ? (
          <p className="text-nex-text text-sm leading-relaxed font-medium break-words">
            {notice.message}
          </p>
        ) : (
          <div className="flex shrink-0 flex-col items-center justify-center py-4 text-center">
            <Megaphone className="text-nex-muted/50 mb-1 h-7 w-7" />
            <p className="text-nex-muted text-xs font-medium">{t('dashboard.noNotices')}</p>
          </div>
        )}
      </div>
    </div>
  )
}
