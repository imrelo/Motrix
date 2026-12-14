import { transport } from '@renderer/lib/transport'
import { Queries } from '@shared/protocol/queries'
import {
  type TaskConnectionsSnapshot,
  TaskConnectionsSnapshotSchema,
} from '@shared/schemas/task-connections'
import { useCallback, useEffect, useRef, useState } from 'react'

interface ConnectionsState {
  taskId: string
  snapshot: TaskConnectionsSnapshot | null
  isLoading: boolean
  hasError: boolean
}

export function useTaskConnections(taskId: string) {
  const [state, setState] = useState<ConnectionsState>({
    taskId,
    snapshot: null,
    isLoading: true,
    hasError: false,
  })
  const refreshRef = useRef<() => void>(() => {})
  const retry = useCallback(() => refreshRef.current(), [])

  useEffect(() => {
    let cancelled = false
    let inFlight = false
    let reloadPending = false
    let generation = 0
    setState({ taskId, snapshot: null, isLoading: true, hasError: false })

    const load = async () => {
      if (cancelled || document.hidden || inFlight) return
      inFlight = true
      const requestGeneration = generation
      try {
        const snapshot = TaskConnectionsSnapshotSchema.parse(
          await transport.invoke(Queries.GetTaskConnections, { taskId })
        )
        if (snapshot.taskId !== taskId)
          throw new Error('Task snapshot mismatch')
        if (!cancelled && requestGeneration === generation) {
          setState({ taskId, snapshot, isLoading: false, hasError: false })
        }
      } catch {
        if (!cancelled && requestGeneration === generation) {
          setState((previous) => ({
            ...previous,
            isLoading: false,
            hasError: true,
          }))
        }
      } finally {
        inFlight = false
        if (reloadPending && !cancelled) {
          reloadPending = false
          void load()
        }
      }
    }
    const refresh = () => {
      generation += 1
      if (inFlight) reloadPending = true
      else void load()
    }
    refreshRef.current = refresh
    const detach = transport.onConnectionChange?.((event) => {
      if (event.state === 'connected') refresh()
    })
    document.addEventListener('visibilitychange', refresh)
    void load()
    const timer = setInterval(() => void load(), 1000)

    return () => {
      cancelled = true
      clearInterval(timer)
      detach?.()
      document.removeEventListener('visibilitychange', refresh)
      refreshRef.current = () => {}
    }
  }, [taskId])

  return {
    snapshot: state.taskId === taskId ? state.snapshot : null,
    isLoading: state.taskId !== taskId || state.isLoading,
    hasError: state.taskId === taskId && state.hasError,
    retry,
  }
}
