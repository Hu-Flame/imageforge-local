"""ImageForge Local 的可选静态入口，仅监听本机回环地址。"""
import argparse
from functools import partial
from http.client import HTTPConnection
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import re
import sys
from threading import Thread
from urllib.parse import urlsplit
import webbrowser

ROOT = Path(__file__).resolve().parent
MIME = {".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml"}


class StaticFiles(SimpleHTTPRequestHandler):
    extensions_map = MIME

    def send_head(self):
        # 只开放本目录的页面资源，不提供目录列表、启动器或上级工作区文件。
        name = urlsplit(self.path).path
        if name == "/":
            name = "/index.html"
        file = ROOT / name[1:]
        if (not re.fullmatch(r"/[\w.-]+", name) or file.suffix not in MIME
                or file.resolve().parent != ROOT or not file.is_file()):
            self.send_error(404)
            return None
        self.path = name
        return super().send_head()

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, *args):
        pass


def check(server):
    """通过真实的回环连接检查首页及其引用的脚本、样式和图标。"""
    Thread(target=server.serve_forever, daemon=True).start()
    try:
        paths = ["/"]
        for path in paths:
            conn = HTTPConnection(*server.server_address, timeout=5)
            try:
                conn.request("GET", path)
                response = conn.getresponse()
                content = response.read()
                mime = MIME[Path(path).suffix or ".html"]
                if response.status != 200 or not content or response.getheader("Content-Type") != mime:
                    raise SystemExit("静态资源检查失败 " + path)
                if path == "/":
                    head = content.decode("utf-8-sig").partition("</head>")[0]
                    paths.extend("/" + ref for ref in re.findall(r'(?:href|src)="([^"]+)"', head))
                print("OK", path, len(content))
            finally:
                conn.close()
    finally:
        server.shutdown()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="检查本地资源后退出，不打开浏览器")
    parser.add_argument("--no-browser", action="store_true", help="仅启动服务，不打开浏览器")
    args = parser.parse_args()
    handler = partial(StaticFiles, directory=str(ROOT))
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        url = "http://127.0.0.1:{}/".format(server.server_port)
        print("ImageForge Local", url, flush=True)
        if args.check:
            check(server)
            return
        print("在 Chrome 或 Edge 中打开以上地址，按 Ctrl+C 关闭服务。", flush=True)
        if not args.no_browser:
            Thread(target=webbrowser.open_new_tab, args=(url,), daemon=True).start()
        server.serve_forever()


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
    except OSError as exc:
        sys.exit("无法启动或连接本地服务，可双击 index.html 离线运行。\n" + str(exc))
