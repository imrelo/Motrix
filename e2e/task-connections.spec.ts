import type { ElectronApplication, Page } from '@playwright/test'
import { Commands } from '@shared/protocol/commands'
import { Events } from '@shared/protocol/events'
import { Queries } from '@shared/protocol/queries'
import type {
  TaskConnection,
  TaskConnectionsSnapshot,
} from '@shared/schemas/task-connections'
import {
  type DownloadTask,
  TaskKind,
  TaskStatus,
  TaskType,
} from '@shared/types/task'
import { makeDownloadTask } from '../src/test-utils/task'
import {
  expect,
  findAddTaskWindow,
  test,
  waitForEngineReady,
} from './fixtures/electron-app'
import { startHttpFixture } from './fixtures/http-server'
import { setTaskInspectorContentSize } from './fixtures/task-inspector-activity'

const TASK_ID = 'connections-smoke'

async function invoke<T>(
  page: Page,
  channel: string,
  payload?: unknown
): Promise<T> {
  return page.evaluate(
    async ({ channel, payload }) => {
      const api = (
        window as unknown as {
          motrix: {
            invoke: (channel: string, payload?: unknown) => Promise<unknown>
          }
        }
      ).motrix
      return api.invoke(channel, payload)
    },
    { channel, payload }
  ) as Promise<T>
}

async function publishTask(app: ElectronApplication, task: DownloadTask) {
  await app.evaluate(
    ({ webContents }, { channel, task }) => {
      for (const contents of webContents.getAllWebContents()) {
        if (!contents.isDestroyed()) contents.send(channel, [task])
      }
    },
    { channel: Events.TaskUpdated, task }
  )
}

test('HTTP Connections reads real servers, clears on pause and returns after resume', async ({
  electronApp,
  mainWindow,
}, testInfo) => {
  test.setTimeout(90_000)
  const fixture = await startHttpFixture({
    size: 8 * 1024 * 1024,
    pathname: '/connections-live.bin',
    throttleBytesPerSecond: 128 * 1024,
  })
  try {
    await waitForEngineReady(mainWindow)
    await setTaskInspectorContentSize(electronApp, mainWindow, 1440, 900)
    await mainWindow
      .getByRole('button', { name: 'New task', exact: true })
      .click()
    const addTask = await findAddTaskWindow(electronApp)
    await addTask.getByRole('textbox', { name: 'URLs' }).fill(fixture.fileUrl)
    await addTask.getByRole('button', { name: 'Download', exact: true }).click()
    await mainWindow
      .getByRole('link', { name: 'Downloads', exact: true })
      .click()
    let task: DownloadTask | undefined
    await expect
      .poll(async () => {
        task = (
          await invoke<DownloadTask[]>(mainWindow, Queries.ListTasks)
        ).find((row) => row.name === 'connections-live.bin')
        return task?.status
      })
      .toBe(TaskStatus.Downloading)
    if (!task) throw new Error('HTTP fixture task missing')
    const taskId = task.id
    await mainWindow.locator(`[data-task-id="${taskId}"]`).dblclick()
    const inspector = mainWindow.getByRole('dialog', { name: 'Task Inspector' })
    await inspector
      .getByRole('tab', { name: 'Connections', exact: true })
      .click()
    const panel = inspector.getByTestId('task-connections')
    const rows = panel.locator('[data-server-connection-id]')
    await expect(rows.first()).toContainText(fixture.baseUrl)
    await expect(rows.first()).toContainText('Connected')
    await expect
      .poll(async () => {
        const snapshot = await invoke<TaskConnectionsSnapshot>(
          mainWindow,
          Queries.GetTaskConnections,
          { taskId }
        )
        return snapshot.servers?.some(
          (row) => row.downloadSpeed !== null && row.downloadSpeed > 0
        )
      })
      .toBe(true)
    expect(await panel.getByRole('progressbar').count()).toBe(0)
    await expect(panel.getByRole('table')).toHaveAttribute('aria-colcount', '4')
    await expect(panel.getByRole('columnheader')).toHaveCount(4)
    await mainWindow.screenshot({
      path: testInfo.outputPath('connections-http-live.png'),
    })

    await inspector.getByRole('button', { name: 'Pause', exact: true }).click()
    await expect(rows).toHaveCount(0)
    await expect(panel.getByRole('status')).toContainText('paused')
    await expect(
      invoke<TaskConnectionsSnapshot>(mainWindow, Queries.GetTaskConnections, {
        taskId,
      })
    ).resolves.toMatchObject({ live: false, servers: [] })
    await inspector.getByRole('button', { name: 'Resume', exact: true }).click()
    await expect(rows.first()).toContainText(fixture.baseUrl)
    await mainWindow.setViewportSize({ width: 390, height: 900 })
    expect(
      await mainWindow.evaluate(
        () =>
          document.documentElement.scrollWidth <=
          document.documentElement.clientWidth
      )
    ).toBe(true)
    await mainWindow.screenshot({
      path: testInfo.outputPath('connections-http-390.png'),
    })
    await invoke(mainWindow, Commands.PauseTask, taskId)
  } finally {
    await fixture.close()
  }
})

test('Connections supports FTP server rows while BitTorrent/magnet keep Peers', async ({
  electronApp,
  mainWindow,
}, testInfo) => {
  await waitForEngineReady(mainWindow)
  await setTaskInspectorContentSize(electronApp, mainWindow, 1280, 900)
  await mainWindow.getByRole('link', { name: 'Downloads', exact: true }).click()
  await expect(mainWindow.getByTestId('downloads-loading')).toHaveCount(0)
  const ftpTask = makeDownloadTask({
    id: 'ftp-monitor',
    type: TaskType.Ftp,
    name: 'FTP transfer.iso',
  })
  await installSnapshot(electronApp, {
    taskId: ftpTask.id,
    live: true,
    connections: [],
    servers: [
      {
        id: 'ftp:1',
        fileIndex: 1,
        endpoint: 'ftp://files.example:2121',
        downloadSpeed: 0,
      },
      {
        id: 'ftp:2',
        fileIndex: 1,
        endpoint: 'ftp://files.example:2121',
        downloadSpeed: null,
      },
    ],
  })
  await publishTask(electronApp, ftpTask)
  await mainWindow.locator('[data-task-id="ftp-monitor"]').dblclick()
  const inspector = mainWindow.getByRole('dialog', { name: 'Task Inspector' })
  await inspector.getByRole('tab', { name: 'Connections', exact: true }).click()
  const panel = inspector.getByTestId('task-connections')
  await expect(
    panel.locator('[data-server-connection-id="ftp:1"]')
  ).toContainText('0 B/s')
  await expect(
    panel.locator('[data-server-connection-id="ftp:2"]')
  ).toContainText('—')
  await expect(panel).toContainText('Connected: 2')
  await mainWindow.screenshot({
    path: testInfo.outputPath('connections-ftp.png'),
  })

  await electronApp.evaluate(({ ipcMain }, channel) => {
    ipcMain.removeHandler(channel)
    ipcMain.handle(channel, () => [
      {
        id: '192.0.2.20:6881',
        ip: '192.0.2.20',
        port: 6881,
        client: 'Transmission',
        clientVersion: '4.0',
        progress: 0.5,
        downSpeed: 32768,
        upSpeed: 4096,
        seeder: false,
        amChoking: false,
        peerChoking: false,
      },
    ])
  }, Queries.GetTaskPeers)
  for (const type of [TaskType.Bt, TaskType.Magnet]) {
    const peerTask = makeDownloadTask({
      id: `peer-${type}`,
      type,
      kind: TaskKind.Bt,
      name: `Peer monitor ${type}`,
    })
    await publishTask(electronApp, peerTask)
    await mainWindow.locator(`[data-task-id="${peerTask.id}"]`).dblclick()
    await expect(
      inspector.getByRole('tab', { name: 'Connections', exact: true })
    ).toHaveCount(0)
    await inspector.getByRole('tab', { name: 'Peers', exact: true }).click()
    const peers = inspector.getByRole('tabpanel')
    await expect(peers).toContainText('192.0.2.20')
    await expect(peers).toContainText('50%')
    await expect(peers).toContainText('Transmission')
    await expect(inspector.getByTestId('task-connections')).toHaveCount(0)
    await mainWindow.screenshot({
      path: testInfo.outputPath(`connections-${type}.png`),
    })
  }
})

async function installSnapshot(
  app: ElectronApplication,
  snapshot: TaskConnectionsSnapshot | null
) {
  await app.evaluate(
    ({ ipcMain }, { channel, snapshot }) => {
      ipcMain.removeHandler(channel)
      ipcMain.handle(channel, () => {
        if (!snapshot) throw new Error('Connection snapshot unavailable')
        return snapshot
      })
    },
    { channel: Queries.GetTaskConnections, snapshot }
  )
}

test('Connections renders live segment states, refreshes and recovers inside the inspector', async ({
  electronApp,
  mainWindow,
}, testInfo) => {
  await waitForEngineReady(mainWindow)
  const empty = await mainWindow.evaluate(
    ({ channel, taskId }) => {
      const api = (
        window as unknown as {
          motrix: {
            invoke: (channel: string, payload: unknown) => Promise<unknown>
          }
        }
      ).motrix
      return api.invoke(channel, { taskId })
    },
    { channel: Queries.GetTaskConnections, taskId: 'missing-task' }
  )
  expect(empty).toEqual({
    taskId: 'missing-task',
    live: false,
    connections: [],
  })

  await setTaskInspectorContentSize(electronApp, mainWindow, 1440, 900)
  await mainWindow.getByRole('link', { name: 'Downloads', exact: true }).click()
  await expect(mainWindow.getByTestId('downloads-loading')).toHaveCount(0)

  const connections: TaskConnection[] = [
    {
      id: 'video:0',
      stream: 'video',
      index: 0,
      kind: 'init',
      status: 'completed',
      downloadedBytes: 1024,
      totalBytes: 1024,
      downloadSpeed: 0,
      attempt: 1,
    },
    {
      id: 'video:1',
      stream: 'video',
      index: 1,
      kind: 'segment',
      status: 'downloading',
      downloadedBytes: 524288,
      totalBytes: 1048576,
      downloadSpeed: 65536,
      attempt: 1,
    },
    {
      id: 'video:2',
      stream: 'video',
      index: 2,
      kind: 'segment',
      status: 'retrying',
      downloadedBytes: 0,
      totalBytes: null,
      downloadSpeed: null,
      attempt: 1,
    },
    {
      id: 'video:3',
      stream: 'video',
      index: 3,
      kind: 'segment',
      status: 'queued',
      downloadedBytes: 0,
      totalBytes: null,
      downloadSpeed: null,
      attempt: 0,
    },
    {
      id: 'audio:0',
      stream: 'audio',
      index: 0,
      kind: 'segment',
      status: 'downloading',
      downloadedBytes: 16384,
      totalBytes: 65536,
      downloadSpeed: 0,
      attempt: 1,
    },
  ]
  await installSnapshot(electronApp, {
    taskId: TASK_ID,
    live: true,
    connections,
  })
  const task = makeDownloadTask({
    id: TASK_ID,
    name: 'Segment monitor.mp4',
    kind: TaskKind.Hls,
    status: TaskStatus.Downloading,
    fileCount: 1,
    connections: 3,
    totalBytes: 2097152,
    downloadedBytes: 541696,
    progress: 0.258,
  })
  await electronApp.evaluate(
    ({ webContents }, { channel, task }) => {
      for (const contents of webContents.getAllWebContents()) {
        if (!contents.isDestroyed()) contents.send(channel, [task])
      }
    },
    { channel: Events.TaskUpdated, task }
  )

  await mainWindow.locator(`[data-task-id="${TASK_ID}"]`).dblclick()
  const inspector = mainWindow.getByRole('dialog', { name: 'Task Inspector' })
  await inspector.getByRole('tab', { name: 'Connections', exact: true }).click()
  const panel = inspector.getByTestId('task-connections')
  const downloading = panel.locator('[data-connection-id="video:1"]')
  const retrying = panel.locator('[data-connection-id="video:2"]')
  await expect(downloading).toContainText('50.0%')
  await expect(retrying).toContainText('Retrying')
  await expect(retrying).toContainText('—')
  await expect(panel.locator('[data-connection-id="audio:0"]')).toContainText(
    '0 B/s'
  )

  for (const width of [1440, 914, 600, 390]) {
    await mainWindow.setViewportSize({ width, height: 900 })
    await expect(
      panel.getByRole('table', { name: 'Connections' })
    ).toBeVisible()
    expect(
      await mainWindow.evaluate(
        () =>
          document.documentElement.scrollWidth <=
          document.documentElement.clientWidth
      )
    ).toBe(true)
    await mainWindow.screenshot({
      path: testInfo.outputPath(`connections-${width}.png`),
    })
  }

  await mainWindow.setViewportSize({ width: 1440, height: 900 })
  const paused = connections.map((connection) => ({
    ...connection,
    status:
      connection.status === 'completed'
        ? ('completed' as const)
        : ('paused' as const),
    downloadSpeed: 0,
  }))
  await installSnapshot(electronApp, {
    taskId: TASK_ID,
    live: true,
    connections: paused,
  })
  await expect(downloading).toContainText('Paused')
  await expect(downloading).toContainText('0 B/s')
  await mainWindow.evaluate(() =>
    document.documentElement.classList.add('dark')
  )
  await mainWindow.screenshot({
    path: testInfo.outputPath('connections-paused-dark.png'),
  })

  const resumed = connections.map((connection) =>
    connection.id === 'video:2'
      ? {
          ...connection,
          status: 'downloading' as const,
          attempt: 2,
          downloadedBytes: 32768,
          totalBytes: 65536,
          downloadSpeed: 8192,
        }
      : connection
  )
  await installSnapshot(electronApp, {
    taskId: TASK_ID,
    live: true,
    connections: resumed,
  })
  await expect(retrying).toContainText('Downloading')
  await expect(retrying).toContainText('50.0%')
  await expect(retrying.getByRole('cell').last()).toHaveText('2')

  await installSnapshot(electronApp, null)
  await expect(panel.getByRole('alert')).toBeVisible()
  await installSnapshot(electronApp, {
    taskId: TASK_ID,
    live: false,
    connections: [],
  })
  await panel.getByRole('button', { name: 'Retry', exact: true }).click()
  await expect(panel.getByRole('alert')).toHaveCount(0)
  await expect(panel.getByRole('status')).toBeVisible()
  await mainWindow.screenshot({
    path: testInfo.outputPath('connections-empty-dark.png'),
  })
})
