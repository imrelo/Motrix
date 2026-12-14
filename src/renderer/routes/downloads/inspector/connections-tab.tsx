/** biome-ignore-all lint/a11y/useSemanticElements: VirtualList dùng div để định vị các hàng ảo; giữ ngữ nghĩa bảng bằng ARIA. */
/** biome-ignore-all lint/a11y/useFocusableInteractive: Các hàng và tiêu đề trong bảng chỉ đọc không phải điểm điều hướng tương tác. */
import { VirtualList } from '@renderer/components/desktop-kit/virtual-list/virtual-list'
import { Button } from '@renderer/components/ui/button'
import { Progress } from '@renderer/components/ui/progress'
import { useByteFormat } from '@renderer/hooks/use-byte-format'
import { useTaskConnections } from '@renderer/hooks/use-task-connections'
import { cn } from '@renderer/lib/utils'
import type {
  TaskConnection,
  TaskServerConnection,
} from '@shared/schemas/task-connections'
import type { DownloadTask } from '@shared/types/task'
import { TaskKind, TaskStatus } from '@shared/types/task'
import { Component, type ReactNode, useMemo } from 'react'
import { useTranslation } from 'react-i18next'

const GRID =
  'grid grid-cols-[minmax(120px,1fr)_96px_180px_136px_96px_64px] items-center gap-3 px-3'
const ROW_HEIGHT = 36
const SERVER_GRID =
  'grid grid-cols-[minmax(200px,1fr)_56px_96px_96px] items-center gap-3 px-3'
const STATUS_ORDER: Record<TaskConnection['status'], number> = {
  error: 0,
  retrying: 1,
  downloading: 2,
  paused: 3,
  queued: 4,
  completed: 5,
}

export function ConnectionRow({
  connection,
  rowIndex,
}: {
  connection: TaskConnection
  rowIndex: number
}) {
  const { t } = useTranslation()
  const { formatBytes, formatSpeed } = useByteFormat()
  const label = `${t(`panel.downloads.inspector.connections.stream.${connection.stream}`)} · ${
    connection.kind === 'init'
      ? t('panel.downloads.inspector.connections.init')
      : t('panel.downloads.inspector.connections.part', {
          number: connection.index + 1,
        })
  }`
  const progress =
    connection.status === 'completed'
      ? 100
      : connection.totalBytes !== null && connection.totalBytes > 0
        ? Math.min(
            100,
            (connection.downloadedBytes / connection.totalBytes) * 100
          )
        : null

  return (
    <div
      role="row"
      data-connection-id={connection.id}
      aria-rowindex={rowIndex + 2}
      className={cn(
        GRID,
        'h-9 border-b border-border/40 text-xs tabular-nums last:border-b-0'
      )}
    >
      <span role="cell" className="truncate" title={label}>
        {label}
      </span>
      <span
        role="cell"
        className={cn(
          'truncate',
          connection.status === 'error'
            ? 'text-destructive'
            : connection.status === 'downloading'
              ? 'text-primary'
              : 'text-muted-foreground'
        )}
      >
        {t(`panel.downloads.inspector.connections.status.${connection.status}`)}
      </span>
      <span role="cell" className="text-end">
        {formatBytes(connection.downloadedBytes)} /{' '}
        {connection.totalBytes === null
          ? '—'
          : formatBytes(connection.totalBytes)}
      </span>
      <div role="cell" className="flex items-center justify-end gap-2">
        {progress === null ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          <>
            <Progress
              value={progress}
              aria-label={label}
              className="h-1.5 flex-1"
            />
            <span className="w-12 text-end">{progress.toFixed(1)}%</span>
          </>
        )}
      </div>
      <span role="cell" className="text-end">
        {connection.downloadSpeed === null
          ? '—'
          : formatSpeed(connection.downloadSpeed)}
      </span>
      <span role="cell" className="text-end">
        {connection.attempt}
      </span>
    </div>
  )
}

function ConnectionsFailure({ retry }: { retry: () => void }) {
  const { t } = useTranslation()
  return (
    <div
      role="alert"
      className="flex items-center justify-between gap-3 p-3 text-xs"
    >
      <span className="text-muted-foreground">
        {t('panel.downloads.inspector.connections.loadFailed')}
      </span>
      <Button variant="outline" size="xs" onClick={retry}>
        {t('panel.downloads.inspector.connections.retry')}
      </Button>
    </div>
  )
}

class ConnectionsBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    return this.state.failed ? (
      <ConnectionsFailure retry={() => this.setState({ failed: false })} />
    ) : (
      this.props.children
    )
  }
}

function ConnectionsContent({ task }: { task: DownloadTask }) {
  const { t } = useTranslation()
  const { snapshot, isLoading, hasError, retry } = useTaskConnections(task.id)
  const connections = snapshot?.connections ?? []
  const sorted = useMemo(
    () =>
      [...connections].sort(
        (a, b) =>
          STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
          a.stream.localeCompare(b.stream) ||
          a.index - b.index
      ),
    [connections]
  )
  const active = connections.filter(
    (connection) =>
      connection.status === 'downloading' || connection.status === 'retrying'
  ).length
  const completed = connections.filter(
    (connection) => connection.status === 'completed'
  ).length

  return (
    <div
      data-testid="task-connections"
      className="flex min-h-26 flex-col gap-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>{t('panel.downloads.inspector.connections.scope')}</span>
        {snapshot?.live && (
          <span className="tabular-nums">
            {t('panel.downloads.inspector.connections.summary', {
              active,
              completed,
              total: connections.length,
            })}
          </span>
        )}
      </div>
      <div
        role="table"
        aria-label={t('panel.downloads.inspector.tab.connections')}
        aria-colcount={6}
        aria-rowcount={sorted.length + 1}
        aria-busy={isLoading}
        className="min-w-[776px] rounded-md border border-border"
      >
        <VirtualList<TaskConnection>
          scrollbar="custom"
          items={sorted}
          getId={(connection) => connection.id}
          rowHeight={ROW_HEIGHT}
          headerHeight={32}
          style={{
            height: Math.min(
              248,
              Math.max(68, sorted.length * ROW_HEIGHT + 32)
            ),
          }}
          renderHeader={() => (
            <div
              role="row"
              aria-rowindex={1}
              className={cn(
                GRID,
                'sticky top-0 z-10 h-8 border-b border-border bg-background text-xs text-muted-foreground'
              )}
            >
              <span role="columnheader">
                {t('panel.downloads.inspector.connections.col.segment')}
              </span>
              <span role="columnheader">
                {t('panel.downloads.inspector.connections.col.status')}
              </span>
              <span role="columnheader" className="text-end">
                {t('panel.downloads.inspector.connections.col.bytes')}
              </span>
              <span role="columnheader" className="text-end">
                {t('panel.downloads.inspector.connections.col.progress')}
              </span>
              <span role="columnheader" className="text-end">
                {t('panel.downloads.inspector.connections.col.speed')}
              </span>
              <span role="columnheader" className="text-end">
                {t('panel.downloads.inspector.connections.col.attempt')}
              </span>
            </div>
          )}
          renderRow={({ item, index }) => (
            <ConnectionRow connection={item} rowIndex={index} />
          )}
          renderEmpty={() =>
            hasError ? null : (
              <p
                role="status"
                className="px-3 py-3 text-xs text-muted-foreground"
              >
                {t(
                  isLoading
                    ? 'panel.downloads.inspector.connections.loading'
                    : snapshot?.live
                      ? 'panel.downloads.inspector.connections.preparing'
                      : 'panel.downloads.inspector.connections.empty'
                )}
              </p>
            )
          }
        />
      </div>
      {hasError && <ConnectionsFailure retry={retry} />}
    </div>
  )
}

export function ServerConnectionRow({
  connection,
  rowIndex,
}: {
  connection: TaskServerConnection
  rowIndex: number
}) {
  const { t } = useTranslation()
  const { formatSpeed } = useByteFormat()
  return (
    <div
      role="row"
      aria-rowindex={rowIndex + 2}
      data-server-connection-id={connection.id}
      className={cn(
        SERVER_GRID,
        'h-9 border-b border-border/40 text-xs tabular-nums last:border-b-0'
      )}
    >
      <span role="cell" className="truncate" title={connection.endpoint}>
        {connection.endpoint}
      </span>
      <span role="cell" className="text-end">
        {connection.fileIndex}
      </span>
      <span role="cell">
        {t('panel.downloads.inspector.connections.server.connected')}
      </span>
      <span role="cell" className="text-end">
        {connection.downloadSpeed === null
          ? '—'
          : formatSpeed(connection.downloadSpeed)}
      </span>
    </div>
  )
}

function ServerConnectionsContent({ task }: { task: DownloadTask }) {
  const { t } = useTranslation()
  const { snapshot, isLoading, hasError, retry } = useTaskConnections(task.id)
  const servers = snapshot?.servers ?? []
  const emptyKey = isLoading
    ? 'loading'
    : snapshot?.unavailable
      ? 'server.unavailable'
      : task.status === TaskStatus.Paused
        ? 'server.paused'
        : task.status === TaskStatus.Completed ||
            task.status === TaskStatus.Removed
          ? 'server.finished'
          : task.status === TaskStatus.Error
            ? 'server.failed'
            : 'server.empty'
  return (
    <div
      data-testid="task-connections"
      className="flex min-h-26 flex-col gap-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>{t('panel.downloads.inspector.connections.server.scope')}</span>
        {snapshot?.live && !snapshot.unavailable && (
          <span className="tabular-nums">
            {t('panel.downloads.inspector.connections.server.summary', {
              total: servers.length,
            })}
          </span>
        )}
      </div>
      <div
        role="table"
        aria-label={t('panel.downloads.inspector.tab.connections')}
        aria-colcount={4}
        aria-rowcount={servers.length + 1}
        aria-busy={isLoading}
        className="min-w-[510px] rounded-md border border-border"
      >
        <VirtualList<TaskServerConnection>
          scrollbar="custom"
          items={servers}
          getId={(server) => server.id}
          rowHeight={ROW_HEIGHT}
          headerHeight={32}
          style={{
            height: Math.min(
              248,
              Math.max(68, servers.length * ROW_HEIGHT + 32)
            ),
          }}
          renderHeader={() => (
            <div
              role="row"
              aria-rowindex={1}
              className={cn(
                SERVER_GRID,
                'sticky top-0 z-10 h-8 border-b border-border bg-background text-xs text-muted-foreground'
              )}
            >
              <span role="columnheader">
                {t('panel.downloads.inspector.connections.server.endpoint')}
              </span>
              <span role="columnheader" className="text-end">
                {t('panel.downloads.inspector.connections.server.file')}
              </span>
              <span role="columnheader">
                {t('panel.downloads.inspector.connections.col.status')}
              </span>
              <span role="columnheader" className="text-end">
                {t('panel.downloads.inspector.connections.col.speed')}
              </span>
            </div>
          )}
          renderRow={({ item, index }) => (
            <ServerConnectionRow connection={item} rowIndex={index} />
          )}
          renderEmpty={() =>
            hasError ? null : (
              <p
                role="status"
                className="px-3 py-3 text-xs text-muted-foreground"
              >
                {t(`panel.downloads.inspector.connections.${emptyKey}`)}
              </p>
            )
          }
        />
      </div>
      {hasError && <ConnectionsFailure retry={retry} />}
    </div>
  )
}

export function ConnectionsTab({ task }: { task: DownloadTask }) {
  const isMedia = task.kind === TaskKind.Hls || task.kind === TaskKind.Mux
  return (
    <ConnectionsBoundary key={task.id}>
      {isMedia ? (
        <ConnectionsContent task={task} />
      ) : (
        <ServerConnectionsContent task={task} />
      )}
    </ConnectionsBoundary>
  )
}
