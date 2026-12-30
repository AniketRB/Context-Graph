@echo off
setlocal
cd /d "%~dp0"
set "CONTEXTGRAPH_HOST=127.0.0.1"
set "CONTEXTGRAPH_PORT=4317"
set "CONTEXTGRAPH_DATA_DIR=%~dp0.demo-data"
set "CONTEXTGRAPH_DB=%~dp0.demo-data\contextgraph.db"
set "CONTEXTGRAPH_LLM_BASE_URL="
set "CONTEXTGRAPH_LLM_MODEL="
set "CONTEXTGRAPH_LLM_API_KEY="
node --import tsx scripts/seed-demo.ts
if errorlevel 1 goto failed
echo.
echo Open http://127.0.0.1:4317 in your browser.
echo Keep this window open. Press Ctrl+C to stop the demo.
echo.
node --import tsx apps/server/src/main.ts
if errorlevel 1 goto failed
exit /b 0
:failed
echo.
echo ContextGraph could not start. Review the error above.
pause
exit /b 1
