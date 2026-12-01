"""Lists gaps in a camera's recordings over the last hour. It only reads data.

The camera must be set to record nonstop. Otherwise, quiet periods look like gaps.
Run from the project folder:
  docker compose exec -T frigate python3 - doorbell < scripts/recording-gaps.py
"""
import json
import sys
import time
from urllib.request import urlopen

camera = sys.argv[1] if len(sys.argv) > 1 else "doorbell"
# Frigate takes a minute or two to save new video, so skip the last 3 minutes.
end = time.time() - 180
start = end - 3600
url = f"http://127.0.0.1:5000/api/{camera}/recordings?after={start}&before={end}"
with urlopen(url, timeout=15) as response:
    segments = sorted(json.load(response), key=lambda s: s["start_time"])
if not segments:
    sys.exit(f"No recordings found for {camera} in the last hour.")

first = max(segments[0]["start_time"], start)
covered = first
gaps = []
for segment in segments:
    if segment["start_time"] - covered > 1:
        gaps.append((covered, segment["start_time"]))
    covered = max(covered, segment["end_time"])
if end - covered > 15:
    gaps.append((covered, end))

size = sum(s.get("segment_size") or 0 for s in segments)  # MB
span = end - first
missing = sum(b - a for a, b in gaps)
print(f"{camera}: checked {span / 60:.0f} minutes, {len(gaps)} gap(s), {missing:.0f} seconds missing")
for a, b in gaps:
    print(f"  {time.strftime('%H:%M:%S', time.localtime(a))}  {b - a:.0f} seconds")
if span >= 600:
    print(f"About {size / span * 86400 / 1024:.0f} GiB a day at this rate")
