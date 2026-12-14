import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
let cli = process.env.MOTRIX_PLUGIN_CLI
if (!cli) {
  try {
    cli = require.resolve('@motrix/plugin-cli/dist/bin/motrix-plugin.js')
  } catch {
    throw new Error(
      'Install @motrix/plugin-cli or set MOTRIX_PLUGIN_CLI to its CLI file path.'
    )
  }
}
const result = spawnSync(process.execPath, [cli, process.argv[2] || 'pack'], {
  cwd: fileURLToPath(new URL('..', import.meta.url)),
  stdio: 'inherit',
})
if (result.error) throw result.error
process.exitCode = result.status ?? 1
