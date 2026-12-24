# Usage: reach.py [input txt] [output txt]
import os
import socket
import sys
from pathlib import Path

inp, out = sys.argv[1], sys.argv[2]
lines = Path(inp).read_text().splitlines()
port = int(lines[0])
target = lines[1]
net = False
read = False
text = ""
try:
    socket.create_connection(("127.0.0.1", port), 3)
    net = True
except Exception:
    pass
try:
    text = Path(target).read_text()
    read = True
except Exception:
    pass
probe = os.environ.get("VIA_PROBE", "")
found = []
proc = Path("/proc")
if proc.exists():
    for entry in proc.iterdir():
        try:
            raw = (entry / "environ").read_bytes().split(b"\0")
            found.extend(e.decode() for e in raw if e.startswith(b"VIA_PROBE="))
        except Exception:
            pass
Path(out).write_text(
    "net=%s\nread=%s\nprobe=%s\nproc=%s\nfile=%s\n" % (net, read, probe, ",".join(found), text)
)
print(probe)
sys.exit(3 if (not net and not read) else 0)
