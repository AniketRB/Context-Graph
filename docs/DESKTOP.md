# Windows desktop application

Download executable assets from the repository's [GitHub Releases](https://github.com/AniketRB/Context-Graph/releases). Packaging source belongs in Git; generated executables do not. The application remains UNLICENSED, as selected by the owner.

## Running

1. Download `ContextGraph-0.2.0-Setup-x64.exe` to install, or open `ContextGraph-0.2.0-Portable-x64.exe` to run without installation.
2. Use the interactive example or create/select a project.
3. Open Integrations and explicitly enable Codex history reading when you want to import your conversations. Install and sign in to Codex separately; the desktop bundle does not include an agent subscription or authentication.
4. Start with Requests & outcomes, then choose a conversation or inspect its graph. Replay the guided introduction from Help.

The bundled runtime removes the need to install Node or pnpm to run the desktop app. An unsigned community build can display Windows publisher prompts; this release does not claim a verified publisher signature.

Personal databases and imported conversation histories are stored outside the installation directory under `%APPDATA%/ContextGraph`. Both installed and portable applications use this per-user directory. Keep that data when updating; back it up with the application fully closed. The database from a source checkout is separate unless you deliberately select or copy it. Do not run two application versions against the same database concurrently.

History watching organizes locally recorded messages; it does not control an independently running agent window. Managed Codex actions and MCP registration are separate explicit choices. Claude MCP access does not provide automatic Claude transcript capture.

## Rebuilding from source

On Windows x64 with Node 22.19 or newer and pnpm 10.28.0:

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm desktop:build
pnpm desktop:smoke
```

Build output is written to the ignored `release/` directory. The first build downloads the pinned desktop toolchain and runtime. Inspect `apps/desktop/package.json`, the desktop configuration and `scripts/build-desktop.mjs` for the exact pinned versions and bundle inputs.

Only application code, built web assets, documentation, runtime dependencies and third-party notices belong in the bundle. `.env`, databases, imported histories, local configuration and test output must remain excluded. Review the packaged runtime and smoke-test results before distributing a build.

## Publishing

Commit source, build configuration, the lockfile, changelog and validation records. Tag the tested source revision, then attach generated artifacts to its GitHub Release. The desktop workflow records the reproducible build path. Do not commit `.exe` assets or personal data.

See [TEST_REPORT.md](TEST_REPORT.md) for which executable and runtime checks were actually performed. A local smoke check does not establish support for every Windows machine.
