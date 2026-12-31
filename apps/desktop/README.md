# Windows desktop application

Install `ContextGraph-0.2.0-Setup-x64.exe`, or run the portable executable, from the repository's GitHub Releases. The application bundles its own Chromium and Node.js runtimes; end users do not install Node, pnpm or this source checkout. Codex itself is still a separate application and must be installed and authenticated to use agent control.

The unsigned build may display a Windows publisher warning. No code-signing certificate or automatic updater is configured. Data remains under `%APPDATA%/ContextGraph`; uninstalling does not delete it. The portable executable uses the same per-user data directory. History import is opt-in. Existing source-launch databases are not silently moved or imported.

## Build on Windows x64

```powershell
corepack enable
pnpm install --frozen-lockfile
pnpm build
pnpm desktop:build
pnpm desktop:smoke
```

`release/` contains the installer, portable executable and unpacked application. These generated files do not belong in Git history. Attach the installer and portable executable to a GitHub Release instead. Packaging source, the lockfile, this guide and the release workflow belong in the repository.

The build downloads pinned Electron 45.8.3 and Node 22.19.0 distributions from their official sources. It verifies the Node archive against the official SHA-256 list and includes runtime and bundled dependency notices. The first build requires network access. Build caches are in `.desktop-cache/` and Electron's normal cache (override with `CONTEXTGRAPH_BUILD_CACHE`, `ELECTRON_CACHE` and `ELECTRON_BUILDER_CACHE`).

The desktop window has no Node access, uses context isolation and sandboxing, rejects permission requests and blocks navigation outside its own loopback server. The server uses an available local port, shuts down with the window and uses a separate ordinary Node runtime so MCP commands work without launching another desktop window. Desktop environment variables cannot expose the server to the network or enable an external analysis model by accident.

The smoke command creates a fresh temporary profile, loads the real packaged UI, checks the local service and writes `test-results/desktop/smoke.json`. It does not import personal conversation history.

After building, exercise the portable launch separately with `node scripts/smoke-desktop.mjs release/ContextGraph-0.2.0-Portable-x64.exe --launch-only`. This records `portable-smoke.json`; its scope is launch/UI/service/renderer isolation. The full default smoke checks the same bundled MCP payload from the unpacked application, because the portable launcher removes its extracted files after exit.

The application icon is original geometric artwork. Rebuild its source asset on Windows with `powershell -File scripts/create-desktop-icon.ps1`.
