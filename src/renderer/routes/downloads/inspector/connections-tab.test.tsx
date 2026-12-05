import '@testing-library/jest-dom/vitest'
import '@renderer/lib/i18n'
import type { VirtualListProps } from '@renderer/components/desktop-kit/virtual-list/types'
import type {
  TaskConnection,
  TaskConnectionsSnapshot,
  TaskServerConnection,
} from '@shared/schemas/task-connections'
import { TaskKind, TaskStatus, TaskType } from '@shared/types/task'
import { makeDownloadTask } from '@test-utils/task'
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const hook = vi.hoisted(() => ({
  snapshot: null as TaskConnectionsSnapshot | null,
  isLoading: false,
  hasError: false,
  retry: vi.fn(),
}))

vi.mock('@renderer/hooks/use-task-connections', () => ({
  useTaskConnections: () => hook,
}))

vi.mock('@renderer/components/desktop-kit/virtual-list/virtual-list', () => ({
  VirtualList: ({
    items,
    renderHeader,
    renderRow,
    renderEmpty,
  }: VirtualListProps<TaskConnection | TaskServerConnection>) => (
    <div>
      {renderHeader?.()}
      {items.length === 0
        ? renderEmpty?.()
        : items.map((item, index) => (
            <div key={item.id}>{renderRow({ item, index, style: {} })}</div>
          ))}
    </div>
  ),
}))

import {
  ConnectionRow,
  ConnectionsTab,
  ServerConnectionRow,
} from './connections-tab'

function connection(overrides: Partial<TaskConnection> = {}): TaskConnection {
  return {
    id: 'video:0',
    stream: 'video',
    index: 0,
    kind: 'segment',
    status: 'downloading',
    downloadedBytes: 500,
    totalBytes: 1000,
    downloadSpeed: 0,
    attempt: 1,
    ...overrides,
  }
}

describe('ConnectionsTab', () => {
  beforeEach(() => {
    hook.snapshot = null
    hook.isLoading = false
    hook.hasError = false
    hook.retry.mockReset()
  })
  afterEach(cleanup)

  it('distinguishes real zero speed from unknown speed and unknown progress', () => {
    const first = render(
      <ConnectionRow connection={connection()} rowIndex={0} />
    )
    expect(screen.getByText('0 B/s')).toBeInTheDocument()
    expect(screen.getByText('50.0%')).toBeInTheDocument()
    first.unmount()
    render(
      <ConnectionRow
        connection={connection({ totalBytes: null, downloadSpeed: null })}
        rowIndex={0}
      />
    )
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
    expect(screen.queryByText(/%/)).not.toBeInTheDocument()
    expect(screen.queryByText('0 B/s')).not.toBeInTheDocument()
    expect(screen.getAllByText('—').length).toBe(2)
  })

  it('updates status and retry attempt without changing row identity', () => {
    const row = connection({ status: 'paused', downloadSpeed: 0 })
    const view = render(<ConnectionRow connection={row} rowIndex={0} />)
    expect(screen.getByText('Paused')).toBeInTheDocument()
    view.rerender(
      <ConnectionRow
        connection={{ ...row, status: 'retrying', attempt: 2 }}
        rowIndex={0}
      />
    )
    expect(screen.getByText('Retrying')).toBeInTheDocument()
    expect(screen.getByText('2')).toBeInTheDocument()
    expect(screen.getByRole('row')).toHaveAttribute(
      'data-connection-id',
      row.id
    )
  })

  it('computes the summary from rows and brings retries ahead of completed segments', () => {
    hook.snapshot = {
      taskId: 'a',
      live: true,
      connections: [
        connection({
          id: 'video:0',
          status: 'completed',
          downloadedBytes: 1000,
        }),
        connection({ id: 'video:1', index: 1, status: 'retrying', attempt: 2 }),
        connection({
          id: 'audio:0',
          stream: 'audio',
          status: 'queued',
          attempt: 0,
        }),
      ],
    }
    render(
      <ConnectionsTab
        task={makeDownloadTask({ id: 'a', kind: TaskKind.Hls })}
      />
    )
    expect(screen.getByText('Active: 1 · Completed: 1 / 3')).toBeInTheDocument()
    expect(screen.getByRole('table')).toHaveAttribute('aria-colcount', '6')
    expect(screen.getAllByRole('columnheader')).toHaveLength(6)
    const rows = within(
      screen.getByRole('table', { name: 'Connections' })
    ).getAllByRole('row')
    expect(rows[1]).toHaveAttribute('data-connection-id', 'video:1')
    expect(rows[3]).toHaveAttribute('data-connection-id', 'video:0')
  })

  it('shows loading and runtime-unavailable states without inventing rows', () => {
    hook.isLoading = true
    const view = render(
      <ConnectionsTab
        task={makeDownloadTask({ id: 'a', kind: TaskKind.Hls })}
      />
    )
    expect(screen.getByRole('status')).toHaveTextContent(
      'Loading connection data…'
    )
    hook.isLoading = false
    hook.snapshot = { taskId: 'a', live: false, connections: [] }
    view.rerender(
      <ConnectionsTab
        task={makeDownloadTask({ id: 'a', kind: TaskKind.Hls })}
      />
    )
    expect(screen.getByRole('status')).toHaveTextContent(
      'No live segment data for this task.'
    )
    expect(screen.getAllByRole('row')).toHaveLength(1)
  })

  it('keeps the last good rows and offers Retry after a failed refresh', () => {
    hook.hasError = true
    hook.snapshot = { taskId: 'a', live: true, connections: [connection()] }
    render(
      <ConnectionsTab
        task={makeDownloadTask({ id: 'a', kind: TaskKind.Hls })}
      />
    )
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Displayed values may be outdated.'
    )
    expect(screen.getByText('50.0%')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(hook.retry).toHaveBeenCalledOnce()
  })

  it('renders server identity and real zero speed without fabricating byte or progress values', () => {
    const server: TaskServerConnection = {
      id: 'server:1',
      fileIndex: 1,
      endpoint: 'https://cdn.example.test',
      downloadSpeed: 0,
    }
    const view = render(
      <ServerConnectionRow connection={server} rowIndex={0} />
    )
    expect(screen.getByRole('row')).toHaveAttribute(
      'data-server-connection-id',
      server.id
    )
    expect(screen.getByText(server.endpoint)).toBeInTheDocument()
    expect(screen.getByText('Connected')).toBeInTheDocument()
    expect(screen.getByText('0 B/s')).toBeInTheDocument()
    expect(screen.getAllByRole('cell')).toHaveLength(4)
    expect(screen.queryByText('—')).toBeNull()
    expect(screen.queryByRole('progressbar')).toBeNull()
    view.rerender(
      <ServerConnectionRow
        connection={{ ...server, downloadSpeed: null }}
        rowIndex={0}
      />
    )
    expect(screen.getAllByText('—')).toHaveLength(1)
    expect(screen.queryByText('0 B/s')).toBeNull()
  })

  it.each([TaskType.Http, TaskType.Ftp, TaskType.Metalink])(
    'shows server rows and count for %s',
    (type) => {
      hook.snapshot = {
        taskId: 'a',
        live: true,
        connections: [],
        servers: [
          {
            id: 'http:1',
            fileIndex: 1,
            endpoint: 'https://cdn.example.test',
            downloadSpeed: 500,
          },
          {
            id: 'http:2',
            fileIndex: 2,
            endpoint: 'https://mirror.example.test',
            downloadSpeed: null,
          },
        ],
      }
      render(<ConnectionsTab task={makeDownloadTask({ id: 'a', type })} />)
      expect(screen.getByText('Connected: 2')).toBeInTheDocument()
      expect(
        screen.getByText(
          'Server connections · Per-connection progress is unavailable.'
        )
      ).toBeInTheDocument()
      expect(screen.getByText('https://cdn.example.test')).toBeInTheDocument()
      expect(screen.queryByText('Attempt')).toBeNull()
      expect(screen.queryByText(/Active:/)).toBeNull()
      expect(screen.getByRole('table')).toHaveAttribute('aria-colcount', '4')
      expect(screen.getAllByRole('columnheader')).toHaveLength(4)
      expect(
        screen.queryByRole('columnheader', { name: 'Downloaded / Total' })
      ).toBeNull()
      expect(
        screen.queryByRole('columnheader', { name: 'Progress' })
      ).toBeNull()
    }
  )

  it.each([
    [
      TaskStatus.Paused,
      'This download is paused. There are no active server connections.',
    ],
    [
      TaskStatus.Completed,
      'This download has finished. There are no active server connections.',
    ],
    [
      TaskStatus.Error,
      'This download stopped with an error. There are no active server connections.',
    ],
    [TaskStatus.Downloading, 'No server connections are currently available.'],
  ] as const)('explains empty server snapshots for %s', (status, message) => {
    hook.snapshot = { taskId: 'a', live: false, connections: [], servers: [] }
    render(<ConnectionsTab task={makeDownloadTask({ id: 'a', status })} />)
    expect(screen.getByRole('status')).toHaveTextContent(message)
    expect(screen.queryByText(/Connected:/)).toBeNull()
  })

  it('distinguishes an unsupported engine from an empty server list', () => {
    hook.snapshot = {
      taskId: 'a',
      live: false,
      connections: [],
      unavailable: true,
    }
    render(<ConnectionsTab task={makeDownloadTask({ id: 'a' })} />)
    expect(screen.getByRole('status')).toHaveTextContent(
      'This engine does not provide server connection details.'
    )
  })

  it('retains stale server rows and offers Retry when refresh fails', () => {
    hook.snapshot = {
      taskId: 'a',
      live: true,
      connections: [],
      servers: [
        {
          id: 'server:1',
          fileIndex: 1,
          endpoint: 'https://cdn.example.test',
          downloadSpeed: 0,
        },
      ],
    }
    hook.hasError = true
    render(<ConnectionsTab task={makeDownloadTask({ id: 'a' })} />)
    expect(screen.getByText('https://cdn.example.test')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Displayed values may be outdated.'
    )
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(hook.retry).toHaveBeenCalledOnce()
  })
})
