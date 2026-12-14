import type { HlsDashPipeline } from '@core/bridge-receiver/pipelines/hls-dash-pipeline'
import type { MediaResolver } from '@core/media/ytdlp/media-resolver'
import { AppError, ErrorCode } from '@shared/errors'
import { parseHlsRetrySource } from '@shared/schemas/hls-retry-source'
import { TaskKind, TaskStatus } from '@shared/types/task'
import type { MediaTaskCoordinator } from './media-task-coordinator'
import type { TaskManager } from './task-manager'

export async function retryHlsTask(
  taskId: string,
  deps: {
    taskManager: TaskManager
    coordinator: Pick<MediaTaskCoordinator, 'retry' | 'canRetry'>
    pipeline: Pick<HlsDashPipeline, 'retryResolved'>
    resolveMedia?: MediaResolver
  }
): Promise<void> {
  const task = deps.taskManager.getById(taskId)
  if (!task || task.kind !== TaskKind.Hls || task.status !== TaskStatus.Error)
    throw new AppError(ErrorCode.TaskNotRetryable, 'HLS retry unavailable')
  const source = task.instances
    .map((instance) => parseHlsRetrySource(instance.payload.hlsRetrySource))
    .find((value) => value !== null)
  if (source && deps.resolveMedia) {
    const resolved = await deps.resolveMedia(source.url, undefined, {
      ...(source.sourceKind ? { sourceKind: source.sourceKind } : {}),
      ...(source.sourceId
        ? { sourceId: source.sourceId }
        : source.exactHeight
          ? { exactHeight: source.exactHeight }
          : {}),
    })
    if (resolved?.kind !== 'hls')
      throw new AppError(
        ErrorCode.TaskNotRetryable,
        'HLS resolution unavailable'
      )
    if (
      deps.taskManager.getById(taskId) !== task ||
      task.status !== TaskStatus.Error
    )
      throw new AppError(ErrorCode.TaskNotRetryable, 'HLS task changed')
    await deps.pipeline.retryResolved({
      taskId,
      saveDir: task.saveDir,
      finalName: task.finalName,
      sourceMeta: task.sourceMeta,
      retrySource: source,
      resolved,
    })
    return
  }
  if (!deps.coordinator.canRetry(taskId))
    throw new AppError(
      ErrorCode.TaskNotRetryable,
      'HLS retry input unavailable'
    )
  await deps.coordinator.retry(taskId)
}
