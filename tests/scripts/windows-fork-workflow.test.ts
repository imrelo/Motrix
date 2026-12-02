import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const expression = (value: string) => `\${{ ${value} }}`
const workflow = require('js-yaml').load(
  readFileSync('.github/workflows/windows-fork-release.yml', 'utf8')
)

describe('Windows fork publication boundary', () => {
  it('requires an explicit dispatch on the fork default branch', () => {
    expect(Object.keys(workflow.on)).toEqual(['workflow_dispatch'])
    expect(workflow.jobs.preflight.if).toBe(
      "github.repository == 'imrelo/Motrix' && github.ref == 'refs/heads/main'"
    )
    expect(workflow.on.workflow_dispatch.inputs.source_ref.default).toBe(
      'custom/hls'
    )
  })

  it('gives write access only to the dependent publisher', () => {
    expect(workflow.permissions).toEqual({ contents: 'read' })
    for (const [name, job] of Object.entries(workflow.jobs)) {
      const permissions = (job as { permissions?: unknown }).permissions
      if (name === 'publish') {
        expect(permissions).toEqual({ contents: 'write' })
      } else {
        expect(permissions).toBeUndefined()
      }
    }
    expect(workflow.jobs.publish.needs).toEqual(['preflight', 'build'])
    expect(workflow.concurrency['cancel-in-progress']).toBe(false)
    expect(workflow.concurrency.group).toBe('windows-fork-release')
  })

  it('resolves an optional version once and passes it to build and publication', () => {
    expect(workflow.on.workflow_dispatch.inputs.version.required).toBe(false)
    expect(workflow.on.workflow_dispatch.inputs.version.default).toBe('')
    expect(workflow['run-name']).toContain('inputs.version ||')
    const metadata = workflow.jobs.preflight.steps.find(
      (step: { id?: string }) => step.id === 'metadata'
    )
    expect(metadata.run).toBe('node scripts/windows-fork-release.mjs metadata')
    expect(metadata.env.GH_TOKEN).toBe(expression('github.token'))
    expect(metadata.env.PACKAGE_FILE).toBe('source/package.json')
    expect(workflow.jobs.preflight.outputs.version).toBe(
      expression('steps.metadata.outputs.version')
    )
    for (const name of ['build', 'publish']) {
      expect(workflow.jobs[name].env.RELEASE_VERSION).toBe(
        expression('needs.preflight.outputs.version')
      )
    }
  })

  it('builds the pinned source while the publisher executes trusted tooling', () => {
    const sourceCheckout = workflow.jobs.build.steps.find(
      (step: { with?: { path?: string } }) => step.with?.path === 'source'
    )
    expect(sourceCheckout.with.ref).toBe(
      expression('needs.preflight.outputs.source_sha')
    )
    for (const step of workflow.jobs.publish.steps) {
      if (step.uses?.startsWith('actions/checkout@')) {
        expect(step.with.ref).toBe(expression('github.workflow_sha'))
        expect(step.with['persist-credentials']).toBe(false)
      }
    }
    expect(JSON.stringify(workflow.jobs.build)).not.toContain('GH_TOKEN')
    expect(JSON.stringify(workflow)).not.toContain('secrets.')
  })

  it('verifies both package forms before uploading and rechecks before publishing', () => {
    const buildCommands = workflow.jobs.build.steps
      .map((step: { run?: string }) => step.run ?? '')
      .join('\n')
    expect(buildCommands).toContain('--app-dir release/win-unpacked')
    expect(buildCommands).toContain('--app-dir release/zip-verify')
    expect(buildCommands).toContain('pnpm run smoke:electron-package')
    const steps = workflow.jobs.publish.steps
    const publishIndex = steps.findIndex((step: { run?: string }) =>
      step.run?.includes('gh release create')
    )
    expect(publishIndex).toBeGreaterThan(0)
    expect(steps[publishIndex - 1].run).toBe(
      'node scripts/windows-fork-release.mjs verify'
    )
    expect(steps[publishIndex].run).toContain("'git/ref/tags/'")
    expect(steps[publishIndex].run).toContain("'releases/tags/'")
    const preflightGuard = workflow.jobs.preflight.steps.find(
      (step: { run?: string }) =>
        step.run?.includes('Tag/release must be unused')
    )
    expect(preflightGuard.run).toContain("'git/ref/tags/'")
    expect(preflightGuard.run).toContain("'releases/tags/'")
    expect(preflightGuard.env.RELEASE_TAG).toBe(
      expression('steps.metadata.outputs.tag')
    )
    expect(steps[publishIndex].run).toContain('--target "$SOURCE_SHA"')
    expect(steps[publishIndex].run).toContain('--prerelease --latest=false')
    expect(steps[publishIndex].env.GH_TOKEN).toBe(expression('github.token'))
    expect(steps[publishIndex].run).not.toMatch(/latest\.yml|beta\.yml/)
  })

  it('configures and verifies the fork update authority before release assembly', () => {
    const steps = workflow.jobs.build.steps
    const configure = steps.findIndex(
      (step: { run?: string }) =>
        step.run === 'node scripts/windows-fork-release.mjs configure'
    )
    const pack = steps.findIndex((step: { run?: string }) =>
      step.run?.includes('electron-builder --win nsis zip')
    )
    const verify = steps.filter(
      (step: { run?: string }) =>
        step.run === 'node ../scripts/windows-fork-release.mjs verify-package'
    )
    expect(configure).toBeGreaterThan(0)
    expect(configure).toBeLessThan(pack)
    expect(steps[configure].env.CONFIG_FILE).toBe(
      'source/electron-builder.json'
    )
    expect(
      verify.map((step: { env: { APP_DIR: string } }) => step.env.APP_DIR)
    ).toEqual(['release/win-unpacked', 'release/zip-verify'])
    const publisher = workflow.jobs.publish.steps.find(
      (step: { run?: string }) => step.run?.includes('gh release create')
    )
    expect(publisher.run).toContain('release-bundle/*.blockmap')
    expect(publisher.run).toContain('release-bundle/*.yml')
  })
})
