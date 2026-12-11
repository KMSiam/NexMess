import { useEffect, useLayoutEffect, useState, useRef, useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuthStore } from '../../stores/authStore'
import { useMessStore } from '../../stores/messStore'
import { supabase } from '../../lib/supabase'
import { ChatMessage } from '../../types/database'
import { Send, MessageSquare, RefreshCw, ChevronUp, Sparkles, Loader2 } from 'lucide-react'
import toast from 'react-hot-toast'

import { usePageTitle } from '../../hooks/usePageTitle'
import { createRealtimeChannelName } from '../../hooks/useRealtimeTable'
import { Skeleton } from '../../components/Skeleton'
import { sanitizeAppError } from '../../lib/errorHandler'
import { callMarketAssistant, type RoommateMentionResponse } from '../../lib/aiAssistant'
import { dhakaToday } from '../../lib/utils'
import ChatBubble from './components/ChatBubble'
import ImageUploader from './components/ImageUploader'
import {
  CHAT_PAGE_SIZE,
  EMPTY_REACTIONS,
  type ChatReaction,
  detectRoommateAiMention,
  getOldestPersistedMessage,
  isNearChatBottom,
  mergePageReactions,
  mergeRealtimeInsertMessage,
  prependUniqueMessages,
  reconcileSentMessage,
  shouldLoadOlderMessages,
} from './chatUtils'

type ScrollAction =
  | { type: 'bottom-instant' }
  | { type: 'bottom-smooth' }
  | { type: 'preserve'; prevScrollHeight: number; prevScrollTop: number }
  | null

function createTempMessageId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `temp-${crypto.randomUUID()}`
  }
  return `temp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

function ChatLoadingSkeleton() {
  const rows = [
    { own: false, width: 'w-44 sm:w-56' },
    { own: true, width: 'w-36 sm:w-48' },
    { own: false, width: 'w-52 sm:w-64' },
    { own: true, width: 'w-40 sm:w-52' },
    { own: false, width: 'w-32 sm:w-44' },
  ]

  return (
    <div className="space-y-4 py-2" aria-busy="true" data-testid="chat-loading-skeleton">
      {rows.map((row, idx) => (
        <div key={idx} className={`flex gap-2 ${row.own ? 'justify-end' : 'justify-start'}`}>
          {!row.own && <Skeleton className="h-7 w-7 shrink-0 rounded-full sm:h-8 sm:w-8" />}
          <div className={`space-y-1.5 ${row.own ? 'items-end' : 'items-start'} flex flex-col`}>
            {!row.own && <Skeleton className="h-3 w-16" />}
            <Skeleton className={`h-10 rounded-2xl ${row.width}`} />
            <Skeleton className="h-2.5 w-10" />
          </div>
        </div>
      ))}
    </div>
  )
}

async function fetchReactionsForMessages(
  messageIds: string[]
): Promise<{ reactions: ChatReaction[]; error: unknown | null }> {
  if (messageIds.length === 0) return { reactions: [], error: null }
  const { data, error } = await supabase
    .from('chat_reactions')
    .select('*')
    .in('message_id', messageIds)
  if (error) {
    return { reactions: [], error }
  }
  return { reactions: (data as ChatReaction[]) || [], error: null }
}

async function fetchMessagePage(
  messId: string,
  beforeCreatedAt?: string
): Promise<{ messages: ChatMessage[]; hasOlder: boolean; error: unknown | null }> {
  let query = supabase
    .from('chat_messages')
    .select('*, profiles(username, avatar_url)')
    .eq('mess_id', messId)

  if (beforeCreatedAt) {
    query = query.lt('created_at', beforeCreatedAt)
  }

  const { data, error } = await query
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(CHAT_PAGE_SIZE + 1)

  if (error) {
    return { messages: [], hasOlder: true, error }
  }

  const rows = (data as ChatMessage[]) || []
  const hasOlder = rows.length > CHAT_PAGE_SIZE
  const pageMessages = rows.slice(0, CHAT_PAGE_SIZE).reverse()
  return { messages: pageMessages, hasOlder, error: null }
}

export default function ChatPage() {
  const { t } = useTranslation()
  usePageTitle(t('chat.title'))

  const { profile, session } = useAuthStore()
  const { currentMess, members } = useMessStore()

  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [reactions, setReactions] = useState<ChatReaction[]>([])
  const [newMessage, setNewMessage] = useState('')
  const [sending, setSending] = useState(false)
  const [aiThinking, setAiThinking] = useState(false)
  const [initialLoading, setInitialLoading] = useState(false)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [hasMore, setHasMore] = useState(false)
  const [showStartBanner, setShowStartBanner] = useState(false)

  const messagesContainerRef = useRef<HTMLDivElement>(null)
  const chatInputRef = useRef<HTMLInputElement>(null)
  const messagesRef = useRef<ChatMessage[]>([])
  const membersRef = useRef(members)
  const profileIdRef = useRef(profile?.id)
  const tRef = useRef(t)
  const activeMessIdRef = useRef<string | undefined>(currentMess?.id)
  const requestSeqRef = useRef(0)

  const initialLoadingRef = useRef(false)
  const loadingOlderRef = useRef(false)
  const hasMoreRef = useRef(false)
  const isNearBottomRef = useRef(true)
  const pendingScrollActionRef = useRef<ScrollAction>(null)

  useEffect(() => {
    membersRef.current = members
  }, [members])

  useEffect(() => {
    profileIdRef.current = profile?.id
  }, [profile?.id])

  useEffect(() => {
    tRef.current = t
  }, [t])

  useLayoutEffect(() => {
    messagesRef.current = messages
  }, [messages])

  // Apply deterministic scroll adjustments synchronously before paint
  useLayoutEffect(() => {
    const action = pendingScrollActionRef.current
    const container = messagesContainerRef.current
    if (!action || !container) return

    pendingScrollActionRef.current = null

    if (action.type === 'bottom-instant') {
      container.scrollTop = container.scrollHeight
      isNearBottomRef.current = true
    } else if (action.type === 'bottom-smooth') {
      if (typeof container.scrollTo === 'function') {
        container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' })
      } else {
        container.scrollTop = container.scrollHeight
      }
      isNearBottomRef.current = true
    } else if (action.type === 'preserve') {
      const heightDiff = container.scrollHeight - action.prevScrollHeight
      container.scrollTop = action.prevScrollTop + heightDiff
      isNearBottomRef.current = isNearChatBottom(container)
    }
  }, [messages, hasMore, showStartBanner])

  // Initial load: fetch only the last 15 messages for snappy startup
  useEffect(() => {
    const messId = currentMess?.id
    activeMessIdRef.current = messId
    const seq = ++requestSeqRef.current

    loadingOlderRef.current = false
    hasMoreRef.current = false
    isNearBottomRef.current = true
    pendingScrollActionRef.current = null
    setAiThinking(false)

    if (!messId) {
      initialLoadingRef.current = false
      setInitialLoading(false)
      setLoadingOlder(false)
      setHasMore(false)
      setShowStartBanner(false)
      setMessages([])
      setReactions([])
      return
    }

    initialLoadingRef.current = true
    setInitialLoading(true)
    setLoadingOlder(false)
    setHasMore(false)
    setShowStartBanner(false)
    setMessages([])
    setReactions([])

    void (async () => {
      try {
        const { messages: pageMsgs, hasOlder, error } = await fetchMessagePage(messId)
        if (seq !== requestSeqRef.current || activeMessIdRef.current !== messId) return

        if (error) {
          toast.error(
            sanitizeAppError(
              error,
              tRef.current('chat.loadError', { defaultValue: 'Failed to load messages' })
            )
          )
          return
        }

        const { reactions: fetchedReactions, error: reactionsError } =
          await fetchReactionsForMessages(pageMsgs.map((m) => m.id))
        if (seq !== requestSeqRef.current || activeMessIdRef.current !== messId) return
        if (reactionsError) {
          toast.error(
            sanitizeAppError(
              reactionsError,
              tRef.current('chat.loadError', { defaultValue: 'Failed to load messages' })
            )
          )
        }

        hasMoreRef.current = hasOlder
        setHasMore(hasOlder)
        pendingScrollActionRef.current = pageMsgs.length > 0 ? { type: 'bottom-instant' } : null
        setReactions(fetchedReactions)
        setMessages(pageMsgs)
      } catch (err) {
        if (seq === requestSeqRef.current && activeMessIdRef.current === messId) {
          toast.error(
            sanitizeAppError(
              err,
              tRef.current('chat.loadError', { defaultValue: 'Failed to load messages' })
            )
          )
        }
      } finally {
        if (seq === requestSeqRef.current && activeMessIdRef.current === messId) {
          initialLoadingRef.current = false
          setInitialLoading(false)
        }
      }
    })()
  }, [currentMess?.id])

  const loadOlderMessages = useCallback(async () => {
    const messId = activeMessIdRef.current
    if (!messId || initialLoadingRef.current || loadingOlderRef.current || !hasMoreRef.current) {
      return
    }

    const oldestMsg = getOldestPersistedMessage(messagesRef.current)
    if (!oldestMsg) return

    const seq = requestSeqRef.current
    loadingOlderRef.current = true
    setLoadingOlder(true)

    try {
      const {
        messages: olderMsgs,
        hasOlder,
        error,
      } = await fetchMessagePage(messId, oldestMsg.created_at)
      if (seq !== requestSeqRef.current || activeMessIdRef.current !== messId) return

      if (error) {
        toast.error(
          sanitizeAppError(
            error,
            tRef.current('chat.loadError', { defaultValue: 'Failed to load messages' })
          )
        )
        return
      }

      const olderIds = olderMsgs.map((m) => m.id)
      const { reactions: fetchedReactions, error: reactionsError } =
        await fetchReactionsForMessages(olderIds)
      if (seq !== requestSeqRef.current || activeMessIdRef.current !== messId) return
      if (reactionsError) {
        toast.error(
          sanitizeAppError(
            reactionsError,
            tRef.current('chat.loadError', { defaultValue: 'Failed to load messages' })
          )
        )
      }

      const container = messagesContainerRef.current
      if (container) {
        pendingScrollActionRef.current = {
          type: 'preserve',
          prevScrollHeight: container.scrollHeight,
          prevScrollTop: container.scrollTop,
        }
      }

      hasMoreRef.current = hasOlder
      setHasMore(hasOlder)
      if (!hasOlder) {
        setShowStartBanner(true)
      }

      if (fetchedReactions.length > 0 || olderIds.length > 0) {
        setReactions((prev) => mergePageReactions(prev, fetchedReactions, olderIds))
      }

      if (olderMsgs.length > 0) {
        setMessages((prev) => prependUniqueMessages(prev, olderMsgs))
      }
    } catch (err) {
      if (seq === requestSeqRef.current && activeMessIdRef.current === messId) {
        toast.error(
          sanitizeAppError(
            err,
            tRef.current('chat.loadError', { defaultValue: 'Failed to load messages' })
          )
        )
      }
    } finally {
      if (seq === requestSeqRef.current && activeMessIdRef.current === messId) {
        loadingOlderRef.current = false
        setLoadingOlder(false)
      }
    }
  }, [])

  // Continuous infinite scroll: fetch older 15 messages smoothly as user approaches top
  const handleScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const target = e.currentTarget
    isNearBottomRef.current = isNearChatBottom(target)

    if (pendingScrollActionRef.current?.type === 'bottom-instant') return

    if (
      shouldLoadOlderMessages({
        scrollTop: target.scrollTop,
        hasMore: hasMoreRef.current,
        loadingOlder: loadingOlderRef.current,
        initialLoading: initialLoadingRef.current,
        hasPersistedCursor: Boolean(getOldestPersistedMessage(messagesRef.current)),
      })
    ) {
      void loadOlderMessages()
    }
  }

  // Fallback for tall viewports where 15 messages fit without a scrollbar yet
  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (e.deltaY >= 0) return
    const target = e.currentTarget
    if (
      shouldLoadOlderMessages({
        scrollTop: target.scrollTop,
        hasMore: hasMoreRef.current,
        loadingOlder: loadingOlderRef.current,
        initialLoading: initialLoadingRef.current,
        hasPersistedCursor: Boolean(getOldestPersistedMessage(messagesRef.current)),
      })
    ) {
      void loadOlderMessages()
    }
  }

  // Subscriptions for new messages and reaction updates
  useEffect(() => {
    if (!currentMess?.id) return

    const channel = supabase
      .channel(createRealtimeChannelName(`chat-realtime-${currentMess.id}`))
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'chat_messages',
          filter: `mess_id=eq.${currentMess.id}`,
        },
        (payload) => {
          const newMsg = payload.new as ChatMessage
          const senderProfile = newMsg.sender_id
            ? membersRef.current.find((m) => m.user_id === newMsg.sender_id)?.profiles
            : undefined
          const completeMsg: ChatMessage = {
            ...newMsg,
            profiles:
              newMsg.sender_id === null
                ? undefined
                : senderProfile || ({ username: 'Unknown' } as ChatMessage['profiles']),
          }

          if (isNearBottomRef.current) {
            pendingScrollActionRef.current = { type: 'bottom-smooth' }
          }

          setMessages((prev) => mergeRealtimeInsertMessage(prev, completeMsg, profileIdRef.current))
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'chat_reactions',
        },
        (payload) => {
          const eventType = payload.eventType
          if (eventType === 'INSERT') {
            const newRx = payload.new as ChatReaction
            setReactions((prev) => (prev.some((r) => r.id === newRx.id) ? prev : [...prev, newRx]))
          } else if (eventType === 'DELETE') {
            const oldRx = payload.old as { id: string }
            setReactions((prev) => prev.filter((r) => r.id !== oldRx.id))
          }
        }
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }, [currentMess?.id])

  const handleSend = async (
    e?: React.FormEvent<HTMLFormElement>,
    customText?: string,
    messageType: 'text' | 'image' = 'text'
  ) => {
    if (e) e.preventDefault()

    const textToSend = customText || newMessage.trim()
    if (!textToSend || !profile?.id || !currentMess?.id) return

    const msgText = textToSend.slice(0, 2000)
    const messId = currentMess.id
    const seq = requestSeqRef.current
    setSending(true)

    const tempId = createTempMessageId()

    const optimisticMsg: ChatMessage = {
      id: tempId,
      mess_id: messId,
      sender_id: profile.id,
      text: msgText,
      message_type: messageType,
      created_at: new Date().toISOString(),
      profiles: {
        username: profile.username,
        avatar_url: profile.avatar_url,
      } as ChatMessage['profiles'],
    }

    pendingScrollActionRef.current = { type: 'bottom-smooth' }
    setMessages((prev) => [...prev, optimisticMsg])
    if (!customText) setNewMessage('')
    setSending(false)

    const { data, error } = await supabase
      .from('chat_messages')
      .insert({
        mess_id: messId,
        sender_id: profile.id,
        text: msgText,
        message_type: messageType,
      })
      .select('*, profiles(username, avatar_url)')
      .single()

    if (seq !== requestSeqRef.current || activeMessIdRef.current !== messId) return

    if (data && !error) {
      setMessages((prev) => reconcileSentMessage(prev, tempId, data as ChatMessage))

      if (messageType === 'text' && detectRoommateAiMention(msgText) && session?.access_token) {
        const recentMessages = messagesRef.current
          .filter((m) => !m.id.startsWith('temp-') && m.message_type !== 'image')
          .slice(-8)
          .map((m) => ({
            username:
              m.sender_id === null ? 'NexMessAI' : m.profiles?.username || t('common.member'),
            text: m.text.slice(0, 220),
          }))

        setAiThinking(true)
        pendingScrollActionRef.current = { type: 'bottom-smooth' }

        void callMarketAssistant<RoommateMentionResponse>(
          {
            mess_id: messId,
            action: 'roommate_chat_mention',
            message: msgText,
            recent_messages: recentMessages,
            date_str: dhakaToday(),
          },
          session.access_token
        )
          .then((res) => {
            if (seq !== requestSeqRef.current || activeMessIdRef.current !== messId) return
            if (res.savedMessage) {
              if (isNearBottomRef.current) {
                pendingScrollActionRef.current = { type: 'bottom-smooth' }
              }
              setMessages((prev) =>
                mergeRealtimeInsertMessage(prev, res.savedMessage!, profileIdRef.current)
              )
            }
          })
          .catch((aiErr: unknown) => {
            if (seq !== requestSeqRef.current || activeMessIdRef.current !== messId) return
            toast.error(
              sanitizeAppError(
                aiErr,
                t('chat.aiError', { defaultValue: 'NexMessAI could not reply right now' })
              )
            )
          })
          .finally(() => {
            if (seq === requestSeqRef.current && activeMessIdRef.current === messId) {
              setAiThinking(false)
            }
          })
      }
    } else {
      setMessages((prev) => prev.filter((m) => m.id !== tempId))
      toast.error(
        sanitizeAppError(error, t('chat.sendError', { defaultValue: 'Failed to send message' }))
      )
    }
  }

  const handleTagAi = () => {
    setNewMessage((prev) => {
      if (detectRoommateAiMention(prev)) return prev
      const trimmed = prev.trimStart()
      return trimmed ? `@ai ${trimmed}` : '@ai '
    })
    chatInputRef.current?.focus()
  }

  const handleAddReaction = useCallback(
    async (messageId: string, emoji: string) => {
      if (!profile?.id) return
      const { error } = await supabase.from('chat_reactions').insert({
        message_id: messageId,
        user_id: profile.id,
        emoji,
      })
      if (error && error.code !== '23505') {
        toast.error('Failed to add reaction')
      }
    },
    [profile?.id]
  )

  const handleRemoveReaction = useCallback(async (reactionId: string) => {
    const { error } = await supabase.from('chat_reactions').delete().eq('id', reactionId)
    if (error) {
      toast.error('Failed to remove reaction')
    }
  }, [])

  const handleImageLoad = useCallback(() => {
    const container = messagesContainerRef.current
    if (!container || !isNearBottomRef.current) return
    container.scrollTop = container.scrollHeight
  }, [])

  const reactionsByMessageId = useMemo(() => {
    const map = new Map<string, ChatReaction[]>()
    for (const rx of reactions) {
      const list = map.get(rx.message_id)
      if (list) {
        list.push(rx)
      } else {
        map.set(rx.message_id, [rx])
      }
    }
    return map
  }, [reactions])

  if (!currentMess) return null

  return (
    <div className="mx-auto flex h-[calc(100dvh-11rem)] min-h-[400px] max-w-3xl flex-col md:h-[calc(100dvh-7.5rem)]">
      <div className="mb-3 flex shrink-0 items-center justify-between">
        <div className="flex items-center gap-3">
          <MessageSquare className="text-nex-primary h-5 w-5 sm:h-6 sm:w-6" />
          <h1 className="text-nex-text text-xl font-bold sm:text-2xl">{t('chat.title')}</h1>
        </div>
      </div>

      <div
        ref={messagesContainerRef}
        onScroll={handleScroll}
        onWheel={handleWheel}
        style={{ overflowAnchor: 'none' }}
        className="nex-card relative min-h-0 flex-1 overflow-y-auto p-3 sm:p-4"
        data-testid="chat-messages-container"
      >
        {initialLoading ? (
          <ChatLoadingSkeleton />
        ) : messages.length === 0 ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center">
            <MessageSquare className="text-nex-muted/20 mb-2 h-12 w-12 animate-bounce" />
            <p className="text-nex-text text-sm font-medium">{t('chat.noMessages')}</p>
            <p className="text-nex-muted mt-1 max-w-xs text-xs">{t('chat.noMessagesDesc')}</p>
          </div>
        ) : (
          <>
            {(hasMore || showStartBanner) && (
              <div className="mb-4 flex min-h-8 items-center justify-center">
                {loadingOlder ? (
                  <div
                    className="bg-nex-elevated text-nex-muted inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs"
                    role="status"
                    aria-live="polite"
                  >
                    <RefreshCw className="text-nex-primary h-3.5 w-3.5 animate-spin" />
                    <span>{t('chat.loadingOlder')}</span>
                  </div>
                ) : hasMore ? (
                  <button
                    type="button"
                    onClick={() => void loadOlderMessages()}
                    className="bg-nex-elevated hover:bg-nex-hover text-nex-muted hover:text-nex-text inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs transition-colors"
                  >
                    <ChevronUp className="h-3.5 w-3.5" />
                    <span>{t('chat.loadOlder')}</span>
                  </button>
                ) : (
                  <span className="text-nex-muted/70 text-[11px] font-medium">
                    {t('chat.beginningOfChat')}
                  </span>
                )}
              </div>
            )}

            <div className="space-y-4">
              {messages.map((msg) => {
                const isOwn = msg.sender_id === profile?.id
                const msgReactions = reactionsByMessageId.get(msg.id) ?? EMPTY_REACTIONS
                return (
                  <ChatBubble
                    key={msg.id}
                    msg={msg}
                    isOwn={isOwn}
                    reactions={msgReactions}
                    currentUserId={profile?.id}
                    onAddReaction={handleAddReaction}
                    onRemoveReaction={handleRemoveReaction}
                    onImageLoad={handleImageLoad}
                  />
                )
              })}
              {aiThinking && (
                <div
                  className="mr-auto flex max-w-[85%] items-center gap-2"
                  role="status"
                  aria-live="polite"
                  data-testid="chat-ai-thinking"
                >
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#2F4B39] via-[#3A5643] to-emerald-600 text-white shadow-xs sm:h-8 sm:w-8">
                    <Sparkles className="h-3.5 w-3.5 animate-pulse" />
                  </div>
                  <div className="bg-nex-surface border-nex-border inline-flex items-center gap-2 rounded-2xl rounded-bl-sm border px-3 py-2 text-xs shadow-xs">
                    <Loader2 className="text-nex-primary h-3.5 w-3.5 animate-spin dark:text-emerald-400" />
                    <span className="text-nex-muted font-medium">{t('chat.aiThinking')}</span>
                  </div>
                </div>
              )}
            </div>
            <div className="h-1 shrink-0" />
          </>
        )}
      </div>

      <form onSubmit={(e) => handleSend(e)} className="mt-2 flex shrink-0 gap-2">
        <ImageUploader
          messId={currentMess.id}
          onUploadComplete={(url) => handleSend(undefined, url, 'image')}
        />
        <button
          type="button"
          onClick={handleTagAi}
          title={t('chat.tagAiTooltip')}
          aria-label={t('chat.tagAiTooltip')}
          className="border-nex-primary/30 bg-nex-primary-light text-nex-primary-ink hover:bg-nex-primary/15 flex shrink-0 cursor-pointer items-center gap-1 rounded-xl border px-2.5 text-xs font-bold transition-colors active:scale-95"
          data-testid="chat-tag-ai-btn"
        >
          <Sparkles className="h-3.5 w-3.5" />
          <span>@ai</span>
        </button>
        <input
          ref={chatInputRef}
          type="text"
          value={newMessage}
          onChange={(e) => setNewMessage(e.target.value)}
          maxLength={2000}
          className="nex-input flex-1 text-base"
          placeholder={t('chat.typeMessage')}
          id="chat-input"
          autoComplete="off"
        />
        <button
          type="submit"
          disabled={sending || !newMessage.trim()}
          aria-label={t('chat.send', { defaultValue: 'Send message' })}
          className="nex-btn-primary px-4 disabled:opacity-50"
          id="chat-send"
        >
          <Send className="h-4 w-4" />
        </button>
      </form>
    </div>
  )
}
