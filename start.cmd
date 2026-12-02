@echo off
rem JARVIS: refresh data, then open the private dashboard in its own app window.
rem Keep this window open while you use JARVIS; closing it stops the server.
title JARVIS server
cd /d "%~dp0"
node collect.js
node export.js
node serve.js 4330 --open
