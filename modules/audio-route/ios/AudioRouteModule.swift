import AVFoundation
import ExpoModulesCore

/// Where audio would play right now. Live Coaching speaks a cue only to headphones, or to Bluetooth earbuds the person
/// confirmed are earbuds: iOS reports a car's hands-free or a Bluetooth speaker with the same port types as AirPods, so
/// Bluetooth alone can't prove only the listener hears it. Otherwise the phone taps instead.
public class AudioRouteModule: Module {
  static let wired: Set<AVAudioSession.Port> = [.headphones]
  static let bluetooth: Set<AVAudioSession.Port> = [.bluetoothA2DP, .bluetoothHFP, .bluetoothLE]
  private var observer: NSObjectProtocol?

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

    // Earbuds taken out or disconnected while a cue is being spoken: iOS moves the sound to the speaker, so the app is
    // told at once and stops speaking.
    OnStartObserving {
      self.observer = NotificationCenter.default.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main) { [weak self] note in
        guard let raw = note.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
              let reason = AVAudioSession.RouteChangeReason(rawValue: raw) else { return }
        if reason == .oldDeviceUnavailable || reason == .override {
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
