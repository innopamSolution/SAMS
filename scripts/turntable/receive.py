"""capture.js 가 보내는 프레임을 받아 지정한 폴더에 저장한다(내 컴퓨터에서만 접속 가능).
사용: python3 receive.py 출력폴더 → 끝나면 아래로 영상 만들기
  ffmpeg -framerate 24 -i 출력폴더/<id>/%03d.jpg -c:v libx264 -crf 30 -preset slow -pix_fmt yuv420p -movflags +faststart <id>.mp4
"""
import base64
import pathlib
import re
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer
from urllib.parse import parse_qs, urlparse

OUT = pathlib.Path(sys.argv[1])


class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        q = parse_qs(urlparse(self.path).query)
        name, i = q.get('name', [''])[0], q.get('i', [''])[0]
        body = self.rfile.read(int(self.headers.get('Content-Length', 0)))
        ok = re.fullmatch(r'[A-Za-z0-9-]+', name) and re.fullmatch(r'\d{1,4}', i)
        if ok:
            folder = OUT / name
            folder.mkdir(parents=True, exist_ok=True)
            (folder / f'{int(i):03d}.jpg').write_bytes(base64.b64decode(body.split(b',', 1)[1]))
        self.send_response(204 if ok else 400)
        self.send_header('Access-Control-Allow-Origin', '*')
        self.end_headers()

    def log_message(self, *args):
        pass


HTTPServer(('127.0.0.1', 5199), Handler).serve_forever()
