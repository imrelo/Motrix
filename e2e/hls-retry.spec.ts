import { spawnSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import path from 'node:path'
import { Commands } from '@shared/protocol/commands'
import { Queries } from '@shared/protocol/queries'
import type { DownloadTask } from '@shared/types/task'
import {
  expect,
  launchMotrix,
  test,
  waitForEngineReady,
} from './fixtures/electron-app'

test('retries a failed HLS task from its source after restart and preserves its identity', async ({
  userDataDir,
  rpcPort,
}, testInfo) => {
  const ffmpeg = process.env.MOTRIX_FFMPEG_BIN
  test.skip(
    !ffmpeg,
    'Set MOTRIX_FFMPEG_BIN to exercise the real HLS mux pipeline'
  )
  const sample = path.join(userDataDir, 'sample.ts')
  const generated = spawnSync(
    ffmpeg!,
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=c=blue:s=160x90:r=10',
      '-t',
      '0.5',
      '-c:v',
      'libx264',
      '-f',
      'mpegts',
      '-y',
      sample,
    ],
    { windowsHide: true, encoding: 'utf8' }
  )
  expect(generated.status, generated.stderr).toBe(0)
  const bytes = await readFile(sample)
  let available = false
  let requests = 0
  const server = createServer((_request, response) => {
    requests++
    if (!available) {
      response.writeHead(403).end()
      return
    }
    response.writeHead(200, {
      'content-type': 'video/mp2t',
      'content-length': bytes.length,
    })
    response.end(bytes)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string')
    throw new Error('No fixture port')
  const baseUrl = `http://127.0.0.1:${address.port}`
  const pluginId = 'test.hls-retry'
  const pluginDir = path.join(userDataDir, 'plugins', pluginId)
  await mkdir(pluginDir, { recursive: true })
  await writeFile(
    path.join(pluginDir, 'motrix-plugin.json'),
    JSON.stringify({
      manifestVersion: 1,
      id: pluginId,
      name: 'HLS retry fixture',
      version: '1.0.0',
      description: 'Local HLS retry fixture',
      categories: ['site-resolver'],
      engines: { motrix: '>=2.0.0 <3.0.0' },
      main: 'plugin.js',
      permissions: ['http'],
      hostPermissions: ['http://127.0.0.1/*'],
      activationEvents: ['onTaskType:http'],
      contributes: {
        commands: [
          {
            id: `${pluginId}.resolve`,
            title: 'Resolve local HLS',
            public: true,
            argsSchema: {
              type: 'object',
              properties: {
                url: { type: 'string' },
                userAgent: { type: 'string' },
              },
              required: ['url'],
              additionalProperties: false,
            },
            resultSchema: {},
          },
        ],
      },
    })
  )
  await writeFile(
    path.join(pluginDir, 'plugin.js'),
    `import { commands } from 'motrix:plugin-api'; commands.register('${pluginId}.resolve', () => (${JSON.stringify({ kind: 'hls', playlist: '#EXTM3U\n#EXT-X-TARGETDURATION:1\n#EXTINF:0.5,\nsegment.ts\n#EXT-X-ENDLIST\n', baseUrl: `${baseUrl}/episode.m3u8`, container: 'mp4', title: 'Retry fixture' })}));`
  )
  let app = await launchMotrix({
    userDataDir,
    rpcPort,
    extraEnv: { MOTRIX_FFMPEG_BIN: ffmpeg },
  })
  try {
    let page = await app.firstWindow()
    await waitForEngineReady(page)
    await page.evaluate(
      ({ channel, saveDir, url }) =>
        window.motrix.invoke(channel, {
          type: 'http',
          uris: [url],
          saveDir,
          filename: 'retry.mp4',
          headers: [],
        }),
      {
        channel: Commands.CreateTask,
        saveDir: path.join(userDataDir, 'downloads'),
        url: `${baseUrl}/episode.m3u8`,
      }
    )
    const readTasks = async () =>
      (await page.evaluate(
        (channel) => window.motrix.invoke(channel),
        Queries.ListTasks
      )) as DownloadTask[]
    await expect.poll(async () => (await readTasks())[0]?.status).toBe('error')
    const original = (await readTasks())[0]
    expect(original.kind).toBe('hls')
    expect(requests).toBeGreaterThan(0)
    // Restart buộc Retry dùng source recipe đã lưu, thay vì input trong memory.
    await app.close()
    available = true
    app = await launchMotrix({
      userDataDir,
      rpcPort,
      extraEnv: { MOTRIX_FFMPEG_BIN: ffmpeg },
    })
    page = await app.firstWindow()
    await waitForEngineReady(page)
    await page.getByRole('link', { name: 'Downloads', exact: true }).click()
    await page.locator(`[data-task-id="${original.id}"]`).dblclick()
    const retry = page
      .getByRole('button', { name: 'Retry', exact: true })
      .first()
    await expect(retry).toBeEnabled()
    await retry.click()
    await expect
      .poll(
        async () =>
          (await readTasks()).find((task) => task.id === original.id)?.status,
        { timeout: 30000 }
      )
      .toBe('completed')
    const tasks = await readTasks()
    expect(tasks).toHaveLength(1)
    expect(tasks[0]).toMatchObject({
      id: original.id,
      createdAt: original.createdAt,
      finalPath: original.finalPath,
      finalName: original.finalName,
      status: 'completed',
      progress: 1,
    })
    expect((await readFile(tasks[0].finalPath)).length).toBeGreaterThan(0)
    expect(tasks[0].errorMessage).toBeFalsy()
    await page.screenshot({
      path: testInfo.outputPath('hls-retry-completed.png'),
    })
  } finally {
    await app.close().catch(() => {})
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})
