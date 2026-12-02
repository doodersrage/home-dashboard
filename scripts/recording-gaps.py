"""Lists gaps in a camera's recordings over the last hour. It only reads data.

The camera must be set to record nonstop. Otherwise, quiet periods look like gaps.
Run from the project folder:
  docker compose exec -T frigate python3 - doorbell < scripts/recording-gaps.py
To check more hours, add the number of hours. That gives a summary for each hour
and lists only gaps of 30 seconds or more:
  docker compose exec -T frigate python3 - doorbell 12 < scripts/recording-gaps.py
"""
import json
import sys
import time
from urllib.request import urlopen

camera = sys.argv[1] if len(sys.argv) > 1 else "doorbell"
hours = float(sys.argv[2]) if len(sys.argv) > 2 else 1
# Frigate takes a minute or two to save new video, so skip the last 3 minutes.
end = time.time() - 180
start = end - 3600 * hours
url = f"http://127.0.0.1:5000/api/{camera}/recordings?after={start}&before={end}"
with urlopen(url, timeout=15) as response:
    segments = sorted(json.load(response), key=lambda s: s["start_time"])
if not segments:
    sys.exit(f"No recordings found for {camera} in that time.")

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
if hours <= 1:
    for a, b in gaps:
        print(f"  {time.strftime('%H:%M:%S', time.localtime(a))}  {b - a:.0f} seconds")
else:
    print("Each hour (start time, gaps, seconds missing):")
    hour = first
    while hour < end:
        inside = [(a, b) for a, b in gaps if hour <= a < hour + 3600]
        lost = sum(b - a for a, b in inside)
        print(f"  {time.strftime('%H:%M', time.localtime(hour))}  {len(inside):3d} gaps  {lost:5.0f} s")
        hour += 3600
    long_gaps = [(a, b) for a, b in gaps if b - a >= 30]
    print(f"Gaps of 30 seconds or more: {len(long_gaps)}")
    for a, b in long_gaps:
        print(f"  {time.strftime('%H:%M:%S', time.localtime(a))}  {b - a:.0f} seconds")
if span >= 600:
    print(f"About {size / span * 86400 / 1024:.0f} GiB a day at this rate")
