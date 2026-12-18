// mote-ears: Mote's native ears on macOS (docs/DESKTOP.md, "Ears"). Started by the menu bar app only
// while the owner has turned ears on and Mote is out; it stops when told (stdin closes) or killed.
//
// Privacy: recognition is on-device only (requiresOnDeviceRecognition). If this Mac can't recognize the
// language on-device, the helper refuses rather than fall back to Apple's servers. Audio goes from the
// microphone to the recognizer and nowhere else; nothing is written to disk. It prints finished
// phrases (and, if asked, words in progress) as JSON lines; the app hands them to the page, which drops
// any phrase without Mote's name unread.
//
//   stdout, one JSON object a line:
//     {"kind":"capturing","on":true}     the microphone is capturing
//     {"kind":"interim","text":"..."}    words in progress (only with --interim)
//     {"kind":"phrase","text":"..."}     a finished phrase (after a short pause)
//     {"kind":"end","reason":"..."}      stopped by itself, and why; the helper then exits
//
//   mote-ears [--interim] [--lang en-US]
//   mote-ears --check     availability and permissions, without asking for any: one JSON line
import AVFoundation
import Foundation
import Speech

setvbuf(stdout, nil, _IOLBF, 0)
let args = CommandLine.arguments
let wantInterim = args.contains("--interim")
let lang = args.firstIndex(of: "--lang").flatMap { $0 + 1 < args.count ? args[$0 + 1] : nil } ?? Locale.preferredLanguages.first ?? "en-US"
/// A pause this long ends a phrase.
let pause: TimeInterval = 0.9

func emit(_ obj: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: obj), let line = String(data: data, encoding: .utf8) else { return }
    print(line)
}

func end(_ reason: String) -> Never {
    emit(["kind": "end", "reason": reason])
    exit(0)
}

guard let recognizer = SFSpeechRecognizer(locale: Locale(identifier: lang)) else {
    end("Speech recognition doesn't support \(lang).")
}
guard args.contains("--check") || recognizer.supportsOnDeviceRecognition else {
    end("This Mac can't recognize \(lang) on-device, and Mote's ears never use a server. (Turning on Dictation in System Settings → Keyboard may download it.)")
}

if args.contains("--check") {
    let names: [SFSpeechRecognizerAuthorizationStatus: String] = [.notDetermined: "not asked", .denied: "declined", .restricted: "restricted", .authorized: "allowed"]
    let mic: [AVAuthorizationStatus: String] = [.notDetermined: "not asked", .denied: "declined", .restricted: "restricted", .authorized: "allowed"]
    emit([
        "kind": "check", "lang": lang, "onDevice": recognizer.supportsOnDeviceRecognition,
        "speech": names[SFSpeechRecognizer.authorizationStatus()] ?? "unknown",
        "microphone": mic[AVCaptureDevice.authorizationStatus(for: .audio)] ?? "unknown",
    ])
    exit(0)
}

final class Ears {
    let recognizer: SFSpeechRecognizer
    let engine = AVAudioEngine()
    let lock = NSLock()
    var request: SFSpeechAudioBufferRecognitionRequest?
    var task: SFSpeechRecognitionTask?
    var lastText = ""
    var silence: DispatchWorkItem?
    var failures: [Date] = []

    init(recognizer: SFSpeechRecognizer) { self.recognizer = recognizer }

    func start() {
        let input = engine.inputNode
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0 else { end("No microphone found.") }
        input.installTap(onBus: 0, bufferSize: 1024, format: format) { [weak self] buffer, _ in
            guard let self else { return }
            self.lock.lock()
            let r = self.request
            self.lock.unlock()
            r?.append(buffer)
        }
        engine.prepare()
        do { try engine.start() } catch { end("The microphone could not start (\(error.localizedDescription)).") }
        emit(["kind": "capturing", "on": true])
        DispatchQueue.main.async { self.next() }
    }

    /// A fresh recognition for the next phrase. The previous one is told its audio has ended (so it
    /// finishes its words) only after this one is taking the microphone's buffers: no deaf gap.
    func next() {
        let req = SFSpeechAudioBufferRecognitionRequest()
        req.requiresOnDeviceRecognition = true
        req.shouldReportPartialResults = true
        req.taskHint = .dictation
        if #available(macOS 13, *) { req.addsPunctuation = false }
        lock.lock()
        let old = request
        request = req
        lock.unlock()
        old?.endAudio()
        lastText = ""
        task = recognizer.recognitionTask(with: req) { [weak self] result, error in
            DispatchQueue.main.async { self?.handle(req, result, error) }
        }
    }

    func handle(_ req: SFSpeechAudioBufferRecognitionRequest, _ result: SFSpeechRecognitionResult?, _ error: Error?) {
        let current = req === request
        if let result {
            let text = result.bestTranscription.formattedString.trimmingCharacters(in: .whitespaces)
            if result.isFinal {
                if !text.isEmpty { emit(["kind": "phrase", "text": text]) }
                if current { next() }
                return
            }
            if current, text != lastText {
                lastText = text
                if wantInterim, !text.isEmpty { emit(["kind": "interim", "text": text]) }
                // A pause ends the phrase: move on, and the old recognition reports it as final.
                silence?.cancel()
                let item = DispatchWorkItem { [weak self] in
                    guard let self, req === self.request, !self.lastText.isEmpty else { return }
                    self.next()
                }
                silence = item
                DispatchQueue.main.asyncAfter(deadline: .now() + pause, execute: item)
            }
        }
        if let error, current {
            // "No speech" and similar end a recognition; start another. Many in a row: give up and say why.
            let now = Date()
            failures = failures.filter { now.timeIntervalSince($0) < 10 } + [now]
            if failures.count > 6 { end("Listening stopped (\(error.localizedDescription)).") }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { [weak self] in
                guard let self, req === self.request else { return }
                self.next()
            }
        }
    }
}

let ears = Ears(recognizer: recognizer)

// Stop when the app closes our stdin (or goes away).
Thread.detachNewThread {
    while readLine() != nil {}
    exit(0)
}

SFSpeechRecognizer.requestAuthorization { status in
    guard status == .authorized else {
        end("Speech recognition permission was declined (System Settings → Privacy & Security → Speech Recognition).")
    }
    AVCaptureDevice.requestAccess(for: .audio) { granted in
        guard granted else {
            end("Microphone permission was declined (System Settings → Privacy & Security → Microphone).")
        }
        DispatchQueue.main.async { ears.start() }
    }
}

dispatchMain()
