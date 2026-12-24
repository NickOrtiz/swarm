# How fast this computer makes the natural voices: pnpm voice:speed, after pnpm voice:setup. Plays nothing.
import os
import sys
import time

from kokoro_onnx import Kokoro

models = os.path.join(sys.argv[1], "models")
kokoro = Kokoro(os.path.join(models, "kokoro-v1.0.onnx"), os.path.join(models, "voices-v1.0.bin"))
took = []
for i in range(5):
    t = time.time()
    samples, rate = kokoro.create("I found one note, and it may be out of date.", voice="bm_george", speed=0.92, lang="en-gb")
    took.append(time.time() - t)
    print(f"{took[-1]:.1f} s to make {samples.size / rate:.1f} s of speech{' (the first is always slower)' if i == 0 else ''}", flush=True)
share = sorted(took[1:])[len(took[1:]) // 2] / (samples.size / rate)
print("\n" + ("Fast enough." if share < 0.75 else "Usable, with a longer wait at the start." if share < 1 else "Too slow: there would be gaps between sentences."), f"({share:.2f} of real time)")
