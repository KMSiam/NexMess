import { useEffect, useState, useCallback, useRef } from 'react'
import { supabase } from '../lib/supabase'
import { Expense, Deposit, FixedCost } from '../types/database'
import { getMonthBoundsDhaka, isActiveFinanceMember } from '../lib/utils'
import { sanitizeAppError } from '../lib/errorHandler'
import { useRealtimeTable } from './useRealtimeTable'

interface UseFinanceDataReturn {
  expenses: Expense[]
  deposits: Deposit[]
  fixedCosts: FixedCost[]
  balances: Record<string, Record<string, unknown>>
  loading: boolean
  error: string | null
  refetch: () => void
  currentMonth: string
}

export function useFinanceData(
  messId: string | undefined,
  membersList: { user_id: string; status: string; left_at?: string | null }[]
): UseFinanceDataReturn {
  const [expenses, setExpenses] = useState<Expense[]>([])
  const [deposits, setDeposits] = useState<Deposit[]>([])
  const [fixedCosts, setFixedCosts] = useState<FixedCost[]>([])
  const [balances, setBalances] = useState<Record<string, Record<string, unknown>>>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const requestIdRef = useRef(0)
  const loadedMessIdRef = useRef<string | undefined>(undefined)

  const { currentMonth, monthStart, monthEnd } = getMonthBoundsDhaka()

  const financeMembers = membersList.filter((m) => isActiveFinanceMember(m, currentMonth))
  const financeMemberIdsStr = JSON.stringify(financeMembers.map((m) => m.user_id))

  const fetchBalances = useCallback(
    async (expectedRequestId?: number): Promise<string | null> => {
      if (!messId) return null
      // Batch all balance RPCs with Promise.all (still per-member until
      // a consolidated RPC is created, but at least they run in parallel)
      const settled = await Promise.all(
        financeMembers.map(async (member) => {
          const { data, error: rpcError } = await supabase.rpc('calculate_member_balance', {
            p_user_id: member.user_id,
            p_mess_id: messId,
            p_month: currentMonth,
          })
          if (rpcError) {
            return { uid: member.user_id, row: null, error: rpcError }
          }
          const row = Array.isArray(data) ? data[0] : data
          return { uid: member.user_id, row, error: null }
        })
      )
      if (expectedRequestId !== undefined && expectedRequestId !== requestIdRef.current) return null

      const failed = settled.filter((item) => item.error)
      let firstError: string | null = null
      if (failed.length > 0) {
        firstError = sanitizeAppError(failed[0].error, 'Failed to calculate member balances')
        console.error('[useFinanceData] Balance RPC error:', firstError)
      }

      const sameMess = loadedMessIdRef.current === messId
      setBalances((prev) => {
        const results: Record<string, Record<string, unknown>> = {}
        for (const item of settled) {
          if (item.error) {
            if (sameMess && prev[item.uid]) {
              results[item.uid] = prev[item.uid]
            }
          } else if (item.row) {
            results[item.uid] = item.row as Record<string, unknown>
          }
        }
        return results
      })
      return firstError
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [messId, currentMonth, financeMemberIdsStr]
  )

  const fetchAllData = useCallback(async () => {
    if (!messId) return
    const requestId = ++requestIdRef.current
    try {
      const [expRes, depRes, fixRes] = await Promise.all([
        supabase
          .from('expenses')
          .select('*, profiles(username)')
          .eq('mess_id', messId)
          .gte('date', monthStart)
          .lte('date', monthEnd)
          .order('date', { ascending: false })
          .limit(1000),
        supabase
          .from('deposits')
          .select('*, profiles!deposits_user_id_fkey(username)')
          .eq('mess_id', messId)
          .gte('date', monthStart)
          .lte('date', monthEnd)
          .order('date', { ascending: false })
          .limit(1000),
        supabase.from('fixed_costs').select('*').eq('mess_id', messId).eq('month', currentMonth),
      ])
      if (requestId !== requestIdRef.current) return

      let firstError: string | null = null
      if (expRes.error) {
        firstError = sanitizeAppError(expRes.error, 'Failed to load expenses')
        console.error('[useFinanceData] Expenses query error:', firstError)
      } else if (expRes.data) {
        setExpenses(expRes.data as Expense[])
      }

      if (depRes.error) {
        const msg = sanitizeAppError(depRes.error, 'Failed to load deposits')
        firstError = firstError || msg
        console.error('[useFinanceData] Deposits query error:', msg)
      } else if (depRes.data) {
        setDeposits(depRes.data as Deposit[])
      }

      if (fixRes.error) {
        const msg = sanitizeAppError(fixRes.error, 'Failed to load fixed costs')
        firstError = firstError || msg
        console.error('[useFinanceData] Fixed costs query error:', msg)
      } else if (fixRes.data) {
        setFixedCosts(fixRes.data as FixedCost[])
      }

      const balError = await fetchBalances(requestId)
      if (requestId !== requestIdRef.current) return
      setError(firstError || balError || null)
    } catch (err) {
      if (requestId !== requestIdRef.current) return
      const msg = sanitizeAppError(err, 'Failed to load finance data')
      console.error('[useFinanceData] Failed to load finance data:', msg)
      setError(msg)
    } finally {
      if (requestId === requestIdRef.current) {
        loadedMessIdRef.current = messId
        setLoading(false)
      }
    }
  }, [messId, monthStart, monthEnd, currentMonth, fetchBalances])

  useEffect(() => {
    if (!messId) {
      requestIdRef.current += 1
      loadedMessIdRef.current = undefined
      setExpenses([])
      setDeposits([])
      setFixedCosts([])
      setBalances({})
      setError(null)
      setLoading(false)
      return
    }
    if (loadedMessIdRef.current !== messId) {
      setExpenses([])
      setDeposits([])
      setFixedCosts([])
      setBalances({})
      setError(null)
      setLoading(true)
    }
    void fetchAllData()
    return () => {
      requestIdRef.current += 1
    }
  }, [messId, fetchAllData])

  // Realtime
  useRealtimeTable(
    messId
      ? [
          { table: 'expenses', filter: `mess_id=eq.${messId}` },
          { table: 'deposits', filter: `mess_id=eq.${messId}` },
          { table: 'fixed_costs', filter: `mess_id=eq.${messId}` },
          { table: 'meals', filter: `mess_id=eq.${messId}` },
        ]
      : [],
    fetchAllData
  )

  return {
    expenses,
    deposits,
    fixedCosts,
    balances,
    loading,
    error,
    refetch: fetchAllData,
    currentMonth,
  }
}
