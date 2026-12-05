import type { EngineAdapter } from '@core/engine/engine-adapter'
import {
  TaskConnectionsRequestSchema,
  type TaskConnectionsSnapshot,
} from '@shared/schemas/task-connections'
import { TaskKind, TaskStatus, TaskType } from '@shared/types/task'
import type { MediaTaskCoordinator } from './media-task-coordinator'
import type { TaskManager } from './task-manager'

export interface GetTaskConnectionsDeps {
  mediaCoordinator: Pick<MediaTaskCoordinator, 'getTaskConnections'>
  taskManager: Pick<TaskManager, 'getById'>
  engineAdapter: Pick<EngineAdapter, 'getTaskServers'>
}

export function createGetTaskConnectionsHandler(deps: GetTaskConnectionsDeps) {
  return async (payload: unknown): Promise<TaskConnectionsSnapshot> => {
    const { taskId } = TaskConnectionsRequestSchema.parse(payload)
    const empty = { taskId, live: false, connections: [] }
    const task = deps.taskManager.getById(taskId)
    if (!task) return empty
    if (task.kind === TaskKind.Hls || task.kind === TaskKind.Mux) {
      const connections = deps.mediaCoordinator.getTaskConnections(taskId)
      return {
        taskId,
        live: connections !== null,
        connections: connections ?? [],
      }
    }
    const isDirect =
      task.kind === TaskKind.Direct &&
      [TaskType.Http, TaskType.Ftp, TaskType.Metalink].includes(task.type)
    if (!isDirect) return empty
    const engineTaskId = task.engineTaskId
    const createdAt = task.createdAt
    const type = task.type
    if (task.status !== TaskStatus.Downloading || !engineTaskId)
      return { ...empty, servers: [] }
    if (!deps.engineAdapter.getTaskServers)
      return { ...empty, servers: [], unavailable: true }

    const stillCurrent = () => {
      const current = deps.taskManager.getById(taskId)
      return (
        current !== undefined &&
        current.createdAt === createdAt &&
        current.engineTaskId === engineTaskId &&
        current.status === TaskStatus.Downloading &&
        current.kind === TaskKind.Direct &&
        current.type === type
      )
    }
    let servers: Awaited<
      ReturnType<NonNullable<EngineAdapter['getTaskServers']>>
    >
    try {
      servers = await deps.engineAdapter.getTaskServers(engineTaskId)
    } catch (error) {
      if (!stillCurrent()) return { ...empty, servers: [] }
      throw error
    }
    if (!stillCurrent()) return { ...empty, servers: [] }
    return { taskId, live: true, connections: [], servers }
  }
}
