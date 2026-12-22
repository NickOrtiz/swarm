// Mote's window helper (M9.2 perching, docs/DESKTOP.md "Perching"): on-screen window rectangles,
// without titles or app names.
//
// CGWindowListCopyWindowInfo gives bounds, layers and window numbers without Screen Recording
// permission; only window *names* need it, and this never reads them (nor owner names). Owner PIDs
// are read only to leave out Mote's own windows (--exclude-pid).
//
//   mote-windows --hz 4 --exclude-pid N   one JSON line per poll: {"displays":[…],"windows":[…]}
//
// It stops when its stdin closes (the app quit or stopped watching), and after --seconds if given.
import CoreGraphics
import Foundation

struct Rect: Codable { let x: Double; let y: Double; let w: Double; let h: Double }
struct Win: Codable { let id: Int; let layer: Int; let rect: Rect }
struct Poll: Codable { let displays: [Rect]; let windows: [Win] }

var excluded = Set<Int>()
var hz = 4.0
var seconds = 0.0
var args = CommandLine.arguments.dropFirst().makeIterator()
while let a = args.next() {
  switch a {
  case "--hz": hz = max(0.5, min(10, Double(args.next() ?? "") ?? 4))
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
  for w in list.prefix(300) {
    let pid = (w[kCGWindowOwnerPID as String] as? Int) ?? -1
    if excluded.contains(pid) { continue }
    let alpha = (w[kCGWindowAlpha as String] as? Double) ?? 1
    if alpha <= 0 { continue }
    guard let b = w[kCGWindowBounds as String] as? [String: Double] else { continue }
    let layer = (w[kCGWindowLayer as String] as? Int) ?? 0
    let number = (w[kCGWindowNumber as String] as? Int) ?? 0
    out.append(Win(id: number, layer: layer, rect: Rect(x: b["X"] ?? 0, y: b["Y"] ?? 0, w: b["Width"] ?? 0, h: b["Height"] ?? 0)))
  }
  return out
}

// Quit when the app closes our stdin.
DispatchQueue.global().async {
  while readLine() != nil {}
  exit(0)
}

let encoder = JSONEncoder()
let started = Date()
setvbuf(stdout, nil, _IOLBF, 0)
while seconds <= 0 || Date().timeIntervalSince(started) < seconds {
  if let data = try? encoder.encode(Poll(displays: displays(), windows: windows())), let line = String(data: data, encoding: .utf8) {
    print(line)
  }
  Thread.sleep(forTimeInterval: 1.0 / hz)
}
