@echo off
setlocal
python -I -B -X utf8 -c "import sys; sys.exit(sys.version_info < (3, 7))" >nul 2>&1
if not errorlevel 1 goto python_ok
py -3 -I -B -X utf8 -c "import sys; sys.exit(sys.version_info < (3, 7))" >nul 2>&1
if not errorlevel 1 goto launcher_ok
echo Python 3.7+ unavailable. Open index.html in Chrome or Edge.
exit /b 1

:python_ok
python -I -B -X utf8 "%~dp0serve.py" %*
exit /b %errorlevel%

:launcher_ok
py -3 -I -B -X utf8 "%~dp0serve.py" %*
exit /b %errorlevel%
