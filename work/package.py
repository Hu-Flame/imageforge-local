"""制作同名便携 ZIP，在归档内逐字节核对交付文件。"""
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
from hashlib import sha256
from io import BytesIO

root = Path(__file__).resolve().parents[1]
out = root / 'outputs'
archive = out / 'ImageForge-Local.zip'
checksum = out / f'{archive.name}.sha256'
files = ('index.html styles.css mark.svg icons.js app.js viewer.js pipeline.js demo.js pdf.js '
         'encoders.js stitch.js c-array.js zip.js start.bat start.sh serve.py README.md test_verify.mjs 验收与修复清单.md').split()
expected = {out / name for name in files}
actual = set(out.iterdir()) - {archive, checksum}
if actual != expected:
    missing = ', '.join(sorted(p.name for p in expected - actual))
    extra = ', '.join(sorted(p.name for p in actual - expected))
    raise SystemExit(f'便携包文件清单不符。缺少 {missing or "无"}，多出 {extra or "无"}')

payload = {name: (out / name).read_bytes() for name in files}
payload['LICENSE'] = (root / 'LICENSE').read_bytes()

# 固定归档时间与权限，避免工作区文件时间影响发布包。
buffer = BytesIO()
with ZipFile(buffer, 'w', ZIP_DEFLATED) as z:
    for name, data in payload.items():
        info = ZipInfo('ImageForge-Local/' + name)
        info.create_system = 3
        info.external_attr = (0o100755 if name == 'start.sh' else 0o100644) << 16
        z.writestr(info, data, compress_type=ZIP_DEFLATED, compresslevel=9)
with ZipFile(buffer) as z:
    if len(z.namelist()) != len(payload) or z.testzip() is not None:
        raise ValueError('便携包完整性校验失败')
    for name, data in payload.items():
        if z.read('ImageForge-Local/' + name) != data:
            raise ValueError(f'便携包内的 {name} 与源文件不一致')

archive_data = buffer.getvalue()
archive_digest = f'{sha256(archive_data).hexdigest()}  {archive.name}\n'
archive.write_bytes(archive_data)
checksum.write_bytes(archive_digest.encode('ascii'))

logs = root / 'logs'
logs.mkdir(exist_ok=True)
digests = [f'{sha256(data).hexdigest()}  {name}' for name, data in payload.items()]
(logs / 'sha256.txt').write_bytes(('\n'.join(digests) + '\n' + archive_digest).encode('utf-8'))
print(f'Portable: {len(payload)} files checked, {len(archive_data)} bytes')
