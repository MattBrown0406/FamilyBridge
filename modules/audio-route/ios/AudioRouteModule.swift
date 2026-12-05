import AVFoundation
import ExpoModulesCore

/// Where audio would play right now. Live Coaching speaks a cue only to headphones, or to Bluetooth earbuds the person
/// confirmed are earbuds: iOS reports a car's hands-free or a Bluetooth speaker with the same port types as AirPods, so
/// Bluetooth alone can't prove only the listener hears it. Otherwise the phone taps instead.
public class AudioRouteModule: Module {
  static let wired: Set<AVAudioSession.Port> = [.headphones]
  static let bluetooth: Set<AVAudioSession.Port> = [.bluetoothA2DP, .bluetoothHFP, .bluetoothLE]
  private var observer: NSObjectProtocol?
  /// The coach's voice for a cue (an mp3 from ElevenLabs). Played straight into the audio session as it is: while Live
  /// Coaching listens, that's the recognizer's play-and-record session, and nothing here changes it or switches it off
  /// (a general player would, and the microphone would stop mid-conversation).
  private var clip: AVAudioPlayer?
  private var clipEnd: ClipEnd?

  /// Sets the session up to play, even with the ringer off, unless the microphone is using it (then it's left alone).
  static func preparePlayback() {
    let session = AVAudioSession.sharedInstance()
    guard session.category != .playAndRecord else { return }
    try? session.setCategory(.playback, mode: .spokenAudio)
    try? session.setActive(true)
  }

  /// After the earbud test: the session it set up is let go, so music or a podcast it paused picks up again. Never
  /// while listening (the recognizer's session is play-and-record, and is left alone).
  static func endPlayback() {
    let session = AVAudioSession.sharedInstance()
    guard session.category == .playback else { return }
    try? session.setActive(false, options: .notifyOthersOnDeactivation)
  }

  public func definition() -> ModuleDefinition {
    Name("AudioRoute")
    Events("onPrivateRouteLost")

    /// The current outputs: their stable id, the name the person knows them by, and whether each is wired headphones
    /// or Bluetooth (anything else, such as the speaker, a car through CarPlay or AirPlay, is "other").
    Function("currentOutputs") { () -> [[String: String]] in
      AVAudioSession.sharedInstance().currentRoute.outputs.map { port in
        let kind = AudioRouteModule.wired.contains(port.portType) ? "wired" : AudioRouteModule.bluetooth.contains(port.portType) ? "bluetooth" : "other"
        return ["uid": port.uid, "name": port.portName, "kind": kind]
      }
    }

    /// Plays a base64 mp3; true when it started. `standalone` is for "Test my earbuds", before listening starts: the
    /// session is set up to play (even with the ringer off) unless the microphone is already using it.
    Function("playClip") { (base64: String, standalone: Bool) -> Bool in
      guard let data = Data(base64Encoded: base64) else { return false }
      if standalone { AudioRouteModule.preparePlayback() }
      do {
        let player = try AVAudioPlayer(data: data)
        self.clip?.stop()
        let end = ClipEnd(standalone: standalone)
        player.delegate = end
        self.clipEnd = end
        self.clip = player
        player.prepareToPlay()
        return player.play()
      } catch {
        return false
      }
    }

    /// Before the earbud test speaks with the iPhone's voice: sound plays even with the ringer off (not while listening).
    Function("preparePlayback") {
      AudioRouteModule.preparePlayback()
    }

    Function("endPlayback") {
      AudioRouteModule.endPlayback()
    }

    Function("stopClip") {
      self.clip?.stop()
      self.clip = nil
    }

    // Earbuds taken out or disconnected while a cue is being spoken: iOS moves the sound to the speaker, so the app is
    // told at once and stops speaking.
    OnStartObserving {
      self.observer = NotificationCenter.default.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main) { [weak self] note in
        guard let raw = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
              let reason = AVAudioSession.RouteChangeReason(rawValue: raw) else { return }
        if reason == .oldDeviceUnavailable || reason == .override {
          // The clip stops here, at once, rather than after a round trip through the app's JavaScript.
          self?.clip?.stop()
          self?.clip = nil
          self?.sendEvent("onPrivateRouteLost", [:])
        }
      }
    }
    OnStopObserving {
      if let o = self.observer { NotificationCenter.default.removeObserver(o) }
      self.observer = nil
    }
  }
}

/// When the earbud test's clip ends by itself, its playback session is let go (a cue's clip leaves the session alone).
final class ClipEnd: NSObject, AVAudioPlayerDelegate {
  let standalone: Bool
  init(standalone: Bool) { self.standalone = standalone }
  func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
    if standalone { AudioRouteModule.endPlayback() }
  }
}
