@echo off
rem JARVIS: refresh data, then open the private local dashboard.
cd /d "%~dp0"
node collect.js
node export.js
start "" chrome "http://localhost:4330"
node serve.js 4330
