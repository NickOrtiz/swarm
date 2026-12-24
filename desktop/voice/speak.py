# Iris's and Void's natural voices (docs/DESKTOP.md, "Natural voices"): text in, sound out, all on this
# computer. The app runs this with the environment `pnpm voice:setup` made, one line of JSON per sentence:
#   {"text": …, "voice": "bm_george", "speed": 0.92}
# and gets a line back, {"rate": 24000, "bytes": n} and then n bytes of 16-bit samples, or {"error": …}.
# It opens no network connection and writes no file. It ends when its input closes.
import json
import os
import sys

out = os.fdopen(os.dup(1), "wb")
os.dup2(2, 1)  # anything a library prints must not mix with the sound

import numpy as np
from kokoro_onnx import Kokoro

models = os.path.join(sys.argv[1], "models")
kokoro = Kokoro(os.path.join(models, "kokoro-v1.0.onnx"), os.path.join(models, "voices-v1.0.bin"))

for line in sys.stdin:
    data = b""
    try:
        ask = json.loads(line)
        lang = "en-gb" if ask["voice"].startswith("b") else "en-us"
        samples, rate = kokoro.create(ask["text"], voice=ask["voice"], speed=ask["speed"], lang=lang)
        samples = np.nan_to_num(np.asarray(samples).reshape(-1))
        data = (np.clip(samples, -1, 1) * 32767).astype("<i2").tobytes()
        head = {"rate": rate, "bytes": len(data)}
    except Exception as e:
        head = {"error": type(e).__name__}  # never the text
    out.write(json.dumps(head).encode() + b"\n" + data)
    out.flush()
