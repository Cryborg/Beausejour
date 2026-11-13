@echo off
rem Lance un petit serveur local puis ouvre le jeu (Python requis : https://www.python.org/).
cd /d "%~dp0"
start "" http://localhost:8765/
py -m http.server 8765 --bind 127.0.0.1 2>nul || python -m http.server 8765 --bind 127.0.0.1
