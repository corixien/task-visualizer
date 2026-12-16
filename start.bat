@echo off
rem Startet den Task Visualizer. Dann im Browser http://localhost:3000 öffnen.
rem Dieses Fenster offen lassen, solange du das Board benutzt.
cd /d "%~dp0"
title Task Visualizer
npm start
pause
