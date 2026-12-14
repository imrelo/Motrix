# Streamfree Native HLS plugin

This optional community plugin resolves supported Yanhh3d and Hoathinh3d episode
pages, Streamfree player URLs and captured Streamfree HLS URLs. Motrix owns segment
downloads, progress, pause/resume and MP4 finalization. The plugin contains no media
downloader or external helper.

The source snapshot is plugin **0.1.11**. Its manifest targets
`>=2.6.0-hls.1 <2.6.0`, the custom host line with plugin HLS handoff and preview
APIs. Plugin 0.1.10 targets the earlier 2.5.2-hls line; resolver behavior is unchanged.
It does not claim compatibility with stock stable Motrix, including 2.6.0. This subtree is
kept separately from host runtime code and is not installed or bundled by the
Motrix application build.

## Build and install

Use a supported Node.js release and install the repository dependencies first.
Install the published `@motrix/plugin-cli` where Node can resolve it, or set
`MOTRIX_PLUGIN_CLI` to the full path of that CLI's JavaScript entry file. No SDK
checkout at a machine-specific location is assumed.

From this directory:

```sh
npm test
npm run validate
npm run build
```

The tests use the containing Motrix checkout's manifest parser and `esbuild`.
The SDK creates the `.moext` archive in `dist/`; generated archives are not source
files and are not committed. Install the archive from Motrix's Plugins screen,
accept its requested permissions and enable the plugin. The installed plugin
does not require Node.js or an SDK checkout.

Create a task with a supported episode URL, for example:

```text
https://hoathinh3d.ee/xem-phim-tien-nghich/tap-169-sv1.html
```

## Source selection and limits

The initial default is **Vietsub 1080 V1**. Preview offers the source choices
present on the episode page. After a successful explicit selection, plugin
storage remembers the source separately for each website; its bare and `www`
hostnames share one preference. Explicit task choices take priority. A missing
saved source falls back without overwriting the preference. Preview alone and
failed resolution do not update it. Direct player and captured manifest URLs
preserve their original source.

Preferences contain only a website key and source ID. Session nonces, media keys,
signed media URLs, cookies and User-Agent values are not stored as preferences.
Reviewed static player scripts may be cached; changed script hashes are rejected
until reviewed. Captured manifest URLs require the Motrix Downloads User-Agent
to match the browser that created the resource. Expired sessions, unsupported
hosts and unavailable selections are rejected. Per-task proxies and automatic
restoration of expired media sessions are outside this resolver's scope.

## Source and notices

Resolver and player compatibility code were adapted from a Gopeed reference
supplied during development; its precise source revision is not recorded in this
snapshot. Existing Noble crypto notices and adaptation details are retained in
`LICENSE`. The adapted crypto bundle is included as source, but its original
build adapter and dependency lockfile are not included; this snapshot does not
claim a reproducible rebuild of that bundle.
