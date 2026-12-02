import type { AppUpdateChannel } from './types/settings'

const STRICT_SEMVER_PATTERN =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|[0-9A-Za-z-]*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|[0-9A-Za-z-]*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/

const FORK_HLS_VERSION_PATTERN =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)-hls\.([1-9]\d*)$/

export function isForkHlsVersion(version: string): boolean {
  const match = FORK_HLS_VERSION_PATTERN.exec(version)
  return match !== null && match[0] === version
}

// Bản HLS giữ channel riêng kể cả khi người dùng đổi stable/beta trong Settings.
export function isVersionAllowedForBuild(
  version: string,
  currentVersion: string,
  channel: AppUpdateChannel
): boolean {
  return isForkHlsVersion(currentVersion)
    ? isForkHlsVersion(version)
    : isVersionAllowedForChannel(version, channel)
}

/** Stable and beta are the only published application update channels. */
export function isVersionAllowedForChannel(
  version: string,
  channel: AppUpdateChannel
): boolean {
  const match = STRICT_SEMVER_PATTERN.exec(version)
  if (!match) return false
  const prerelease = match[4]
  return (
    prerelease === undefined ||
    (channel === 'beta' && prerelease.split('.')[0] === 'beta')
  )
}
