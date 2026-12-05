import { commands, hooks, http, crypto, storage } from 'motrix:plugin-api'
import { createResolver } from './resolver.js'

const resolver = createResolver({ http, crypto, storage })
commands.register('community.streamfree.preview', (args) => resolver.preview(args))
commands.register('community.streamfree.resolve', (args) => resolver.resolve(args))
hooks.beforeCreate(async (context) => {
  if (context.uris.some((url) => resolver.isSupported(url))) {
    throw new Error('Streamfree resolution failed. This source requires a native HLS task; retry the original episode URL.')
  }
  return context
})
