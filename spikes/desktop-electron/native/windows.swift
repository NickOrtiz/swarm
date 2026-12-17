// Spike helper: on-screen window rectangles for the desktop host, without titles or app names.
//
// CGWindowListCopyWindowInfo gives bounds and layers without Screen Recording permission; only
// window *names* need it, and this never reads them (nor owner names). Owner PIDs are read only to
// leave out the shell's own windows.
//
//   windows --once [--exclude-pid N ...]          one JSON line: displays and window rects
//   windows --hz 4 --seconds 30 [--exclude-pid N] one JSON line per poll: timing, count, fullscreen guess
import CoreGraphics
import Foundation

struct Rect: Codable { let x: Double; let y: Double; let w: Double; let h: Double }
struct Win: Codable { let layer: Int; let rect: Rect }

var excluded = Set<Int>()
var hz = 0.0
var seconds = 0.0
var once = false
var args = CommandLine.arguments.dropFirst().makeIterator()
while let a = args.next() {
  switch a {
  case "--once": once = true
  case "--hz": hz = Double(args.next() ?? "") ?? 0
  case "--seconds": seconds = Double(args.next() ?? "") ?? 0
  case "--exclude-pid": if let p = Int(args.next() ?? "") { excluded.insert(p) }
  default: break
  }
}

func displays() -> [Rect] {
  var ids = [CGDirectDisplayID](repeating: 0, count: 16)
  var n: UInt32 = 0
  CGGetActiveDisplayList(16, &ids, &n)
  return ids.prefix(Int(n)).map { id in
    let b = CGDisplayBounds(id)
    return Rect(x: b.origin.x, y: b.origin.y, w: b.size.width, h: b.size.height)
  }
}

func windows() -> [Win] {
  let opts: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
  guard let list = CGWindowListCopyWindowInfo(opts, kCGNullWindowID) as? [[String: Any]] else { return [] }
  var out: [Win] = []
  for w in list {
    let pid = (w[kCGWindowOwnerPID as String] as? Int) ?? -1
    if excluded.contains(pid) { continue }
    let alpha = (w[kCGWindowAlpha as String] as? Double) ?? 1
    if alpha <= 0 { continue }
    guard let b = w[kCGWindowBounds as String] as? [String: Double] else { continue }
    let layer = (w[kCGWindowLayer as String] as? Int) ?? 0
    out.append(Win(layer: layer, rect: Rect(x: b["X"] ?? 0, y: b["Y"] ?? 0, w: b["Width"] ?? 0, h: b["Height"] ?? 0)))
  }
  return out
}

/// A guess: some normal-layer window covers a whole display (a fullscreen app or a presentation).
func fullscreenGuess(_ wins: [Win], _ shows: [Rect]) -> Bool {
  wins.contains { w in
    w.layer == 0 && shows.contains { d in abs(w.rect.x - d.x) < 1 && abs(w.rect.y - d.y) < 1 && abs(w.rect.w - d.w) < 1 && abs(w.rect.h - d.h) < 1 }
  }
}

let enc = JSONEncoder()
func emit<T: Encodable>(_ v: T) {
  if let d = try? enc.encode(v), let s = String(data: d, encoding: .utf8) { print(s); fflush(stdout) }
}

struct Snapshot: Codable { let displays: [Rect]; let windows: [Win]; let fullscreen: Bool; let ms: Double }
struct Poll: Codable { let t: Double; let ms: Double; let count: Int; let normal: Int; let fullscreen: Bool }

if once {
  let t0 = DispatchTime.now().uptimeNanoseconds
  let w = windows()
  let ms = Double(DispatchTime.now().uptimeNanoseconds - t0) / 1e6
  let d = displays()
  emit(Snapshot(displays: d, windows: w, fullscreen: fullscreenGuess(w, d), ms: ms))
  exit(0)
}

let period = hz > 0 ? 1 / hz : 0.25
let start = Date()
while seconds <= 0 || Date().timeIntervalSince(start) < seconds {
  let t0 = DispatchTime.now().uptimeNanoseconds
  let w = windows()
  let d = displays()
  let ms = Double(DispatchTime.now().uptimeNanoseconds - t0) / 1e6
  emit(Poll(t: Date().timeIntervalSince(start), ms: ms, count: w.count, normal: w.filter { $0.layer == 0 }.count, fullscreen: fullscreenGuess(w, d)))
  Thread.sleep(forTimeInterval: period)
}
