import { describe, expect, it } from 'vitest'
import {
  isForkHlsVersion,
  isVersionAllowedForBuild,
} from './app-update-channel'

describe('fork HLS update channel', () => {
  it.each(['2.5.1-hls.3', '2.5.1-hls.4', '2.6.0-hls.1'])(
    'accepts a strict HLS release %s',
    (version) => {
      expect(isForkHlsVersion(version)).toBe(true)
    }
  )

  it.each([
    '2.5.1',
    '2.5.1-beta.3',
    '2.5.1-HLS.3',
    '2.5.1-hls.0',
    '2.5.1-hls.03',
    '02.5.1-hls.3',
    '2.5.1-hls.3+other',
    '2.5.1-hls.3.extra',
    '2.5.1-hls.3\n',
    '2.5.1-hls.3\r\n',
    ' 2.5.1-hls.3',
  ])('rejects an invalid HLS version %j', (version) => {
    expect(isForkHlsVersion(version)).toBe(false)
  })

  it.each(['stable', 'beta'] as const)(
    'keeps a fork build in HLS when the saved setting is %s',
    (channel) => {
      expect(
        isVersionAllowedForBuild('2.5.1-hls.4', '2.5.1-hls.3', channel)
      ).toBe(true)
      for (const version of ['2.5.2', '2.5.2-beta.1', '2.5.2-alpha.1']) {
        expect(isVersionAllowedForBuild(version, '2.5.1-hls.3', channel)).toBe(
          false
        )
      }
    }
  )

  it('retains official stable and beta policies', () => {
    expect(isVersionAllowedForBuild('2.5.2', '2.5.1', 'stable')).toBe(true)
    expect(isVersionAllowedForBuild('2.5.2-beta.1', '2.5.1', 'stable')).toBe(
      false
    )
    expect(isVersionAllowedForBuild('2.5.2-beta.1', '2.5.1', 'beta')).toBe(true)
    expect(isVersionAllowedForBuild('2.5.2-hls.1', '2.5.1', 'beta')).toBe(false)
  })
})
