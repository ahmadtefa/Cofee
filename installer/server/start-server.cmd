@echo off
rem Starts the Almarwa server (private PostgreSQL + API) with data in ProgramData.
set ALMREST_DATA=%ProgramData%\AlmarwaRestaurants
rem PORT is not forced: the server uses 3200 or the next free port up to 3209 (saved in server.port)
set WORKERS=1
cd /d "%~dp0backend"
"%~dp0almrestro-node.exe" dist\main.js >> "%ALMREST_DATA%\server.log" 2>&1
