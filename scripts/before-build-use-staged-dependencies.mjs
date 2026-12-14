import { readFile } from 'node:fs/promises'
import path from 'node:path'

/**
 * Stage đã chuẩn bị dependency closure. Chỉ dùng stage có manifest hợp lệ;
 * trả false để electron-builder không tự thu thập hoặc rebuild dependencies.
 */
export default async function useStagedDependencies(context) {
  const expectedAppDir = path.resolve(context.appDir)
  const stage = JSON.parse(
    await readFile(
      path.join(expectedAppDir, '.motrix-package-stage.json'),
      'utf8'
    )
  )
  const manifest = JSON.parse(
    await readFile(path.join(expectedAppDir, 'package.json'), 'utf8')
  )
  if (
    stage.schemaVersion !== 1 ||
    stage.target?.platform !==
      (context.platform?.nodeName ?? context.platform) ||
    stage.target?.arch !== context.arch ||
    stage.rootVersion !== manifest.version
  ) {
    throw new Error(
      '[before-build-use-staged-dependencies] stage manifest does not match the build'
    )
  }
  return false
}
