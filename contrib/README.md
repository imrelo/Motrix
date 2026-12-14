# Optional community add-ons

These source packages are maintained independently from the Motrix application.
They are not bundled, installed, or enabled by the host build.

- `plugins/community.streamfree/`: Streamfree website resolver for the custom
  HLS host APIs. Its README documents SDK validation, tests, and manual installation.
- `userscripts/`: browser userscript that opens Motrix through its deep link.

The nested Biome configuration preserves the imported add-ons’ existing source
format and keeps them outside the application’s lint policy. Validate the plugin
with its own tests and the Motrix Plugin SDK; check the userscript with
`node --check contrib/userscripts/download-with-motrix.user.js`.

Build outputs, acceptance reports, profiles, and local workspace tools are not
part of these source packages.
