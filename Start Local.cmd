@echo off
setlocal
cd /d "%~dp0"
echo Open http://127.0.0.1:4318 in your browser.
echo Keep this window open. Press Ctrl+C to stop ContextGraph.
node scripts/start-local.mjs
if errorlevel 1 pause
