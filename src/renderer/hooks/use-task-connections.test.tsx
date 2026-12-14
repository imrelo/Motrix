import type { TaskConnectionsSnapshot } from '@shared/schemas/task-connections'
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  onConnectionChange: vi.fn(),
  detach: vi.fn(),
}))

vi.mock('@renderer/lib/transport', () => ({
  transport: {
    invoke: mocks.invoke,
    onConnectionChange: mocks.onConnectionChange,
  },
}))

import { useTaskConnections } from './use-task-connections'

function snapshot(taskId: string): TaskConnectionsSnapshot {
  return { taskId, live: true, connections: [] }
}

describe('useTaskConnections', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
    mocks.invoke.mockReset()
    mocks.onConnectionChange.mockReset().mockReturnValue(mocks.detach)
    mocks.detach.mockReset()
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('polls without overlapping and stops after unmount', async () => {
    let resolve!: (data: unknown) => void
    mocks.invoke.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done
        })
    )
    const hook = renderHook(() => useTaskConnections('a'))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4000)
    })
    expect(mocks.invoke).toHaveBeenCalledTimes(1)
    await act(async () => {
      resolve(snapshot('a'))
    })
    expect(hook.result.current.snapshot?.live).toBe(true)
    mocks.invoke.mockResolvedValue(snapshot('a'))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    expect(mocks.invoke).toHaveBeenCalledTimes(2)
    hook.unmount()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000)
    })
    expect(mocks.invoke).toHaveBeenCalledTimes(2)
    expect(mocks.detach).toHaveBeenCalledOnce()
  })

  it('clears previous task data and ignores a late response after switching tasks', async () => {
    let resolveOld!: (data: unknown) => void
    mocks.invoke.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolveOld = done
        })
    )
    const hook = renderHook(({ id }) => useTaskConnections(id), {
      initialProps: { id: 'a' },
    })
    mocks.invoke.mockResolvedValue(snapshot('b'))
    hook.rerender({ id: 'b' })
    expect(hook.result.current.snapshot).toBeNull()
    await act(async () => {})
    await act(async () => {
      resolveOld(snapshot('a'))
    })
    expect(hook.result.current.snapshot?.taskId).toBe('b')
    expect(hook.result.current.hasError).toBe(false)
  })

  it('supersedes an in-flight snapshot when the transport reconnects', async () => {
    let resolveOld!: (data: unknown) => void
    mocks.invoke.mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolveOld = done
        })
    )
    const hook = renderHook(() => useTaskConnections('a'))
    mocks.invoke.mockResolvedValue({ ...snapshot('a'), live: false })
    await act(async () => {
      mocks.onConnectionChange.mock.calls[0][0]({ state: 'connected' })
      resolveOld(snapshot('a'))
    })
    expect(mocks.invoke).toHaveBeenCalledTimes(2)
    expect(hook.result.current.snapshot?.live).toBe(false)
  })

  it('reports invalid payloads and allows retry, preserving the last good data on refresh failure', async () => {
    mocks.invoke.mockResolvedValue({ taskId: 'a', connections: 'invalid' })
    const hook = renderHook(() => useTaskConnections('a'))
    await act(async () => {})
    expect(hook.result.current.hasError).toBe(true)
    expect(hook.result.current.isLoading).toBe(false)
    mocks.invoke.mockResolvedValue(snapshot('a'))
    await act(async () => {
      hook.result.current.retry()
    })
    expect(hook.result.current.hasError).toBe(false)
    mocks.invoke.mockRejectedValue(new Error('offline'))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })
    expect(hook.result.current.snapshot).toEqual(snapshot('a'))
    expect(hook.result.current.hasError).toBe(true)
  })

  it('suspends hidden documents and refreshes immediately when visible', async () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    mocks.invoke.mockResolvedValue(snapshot('a'))
    renderHook(() => useTaskConnections('a'))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000)
    })
    expect(mocks.invoke).not.toHaveBeenCalled()
    hidden.mockReturnValue(false)
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    expect(mocks.invoke).toHaveBeenCalledOnce()
  })

  it('rejects a valid snapshot belonging to another task', async () => {
    mocks.invoke.mockResolvedValue(snapshot('wrong-task'))
    const hook = renderHook(() => useTaskConnections('a'))
    await act(async () => {})
    expect(hook.result.current.snapshot).toBeNull()
    expect(hook.result.current.hasError).toBe(true)
  })
})
