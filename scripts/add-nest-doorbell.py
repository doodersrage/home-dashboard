"""Adds the Nest doorbell (RTSP) to Frigate's config and keeps the other settings.

Run from the project folder while Frigate is running:
  docker compose exec -T frigate python3 - < scripts/add-nest-doorbell.py

Saves a backup first, and changes nothing if a doorbell is already there.
The login details stay in .env. Set them up first: see docs/nest.md.
"""
import io
import shutil
import sys
import time
from pathlib import Path

from ruamel.yaml import YAML

CONFIG = Path("/config/config.yml")
SOURCE = (
    "nest:?client_id={FRIGATE_NEST_CLIENT_ID}&client_secret={FRIGATE_NEST_CLIENT_SECRET}"
    "&refresh_token={FRIGATE_NEST_REFRESH_TOKEN}&project_id={FRIGATE_NEST_PROJECT_ID}"
    "&device_id={FRIGATE_NEST_DEVICE_ID}&protocols=RTSP"
)

yaml = YAML()
yaml.preserve_quotes = True
yaml.width = 4096
yaml.indent(mapping=2, sequence=4, offset=2)

config = yaml.load(CONFIG.read_text())
streams = (config.get("go2rtc") or {}).get("streams")
cameras = config.get("cameras")
if not streams or not cameras:
    sys.exit("Nothing changed: the config needs go2rtc streams and cameras first.")
if "doorbell" in streams or "doorbell" in cameras:
    sys.exit("Nothing changed: the config already has a doorbell.")

streams["doorbell"] = [SOURCE]
cameras["doorbell"] = {
    "ffmpeg": {
        "output_args": {"record": "preset-record-generic"},  # No sound in recordings
        "inputs": [
            {
                "path": "rtsp://127.0.0.1:8554/doorbell",
                "input_args": "preset-rtsp-restream",
                "roles": ["record", "detect"],
            }
        ],
    },
    # Records nonstop so gaps show up. After the test, set this to 0.
    "record": {"continuous": {"days": 1}},
}

# Build the new text before touching the file, then write in place to keep its owner.
text = io.StringIO()
yaml.dump(config, text)
backup = CONFIG.with_name(f"config.yml.before-doorbell-{time.strftime('%Y%m%d-%H%M%S')}")
shutil.copy2(CONFIG, backup)
CONFIG.write_text(text.getvalue())
print(f"Doorbell added. Backup: frigate/config/{backup.name}")
