@echo off
rem Refresh public project data, then open Mission Control locally.
cd /d "%~dp0"
node export.js
start "" chrome "http://localhost:4330"
node serve.js 4330
