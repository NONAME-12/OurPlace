import UIKit
import Capacitor

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        window?.rootViewController = RoomController()
        window?.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}

import AVFAudio
import WidgetKit

final class RoomController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(RoomPlugin())
    }
}

@objc(RoomPlugin)
public final class RoomPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "RoomPlugin"
    public let jsName = "RoomNative"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "sync", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "capabilities", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "widget", returnType: CAPPluginReturnPromise)
    ]
    private let group = "group.app.ourplace.together"
    private var active = false
    private var lastState = ""
    @objc func capabilities(_ call: CAPPluginCall) {
        call.resolve(["push": true])
    }
    @objc func widget(_ call: CAPPluginCall) {
        guard let folder = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group),
              let store = UserDefaults(suiteName: group) else {
            call.reject("Подключите App Groups для виджета")
            return
        }
        let token = call.getString("token") ?? ""
        let endpoint = call.getString("url") ?? ""
        var file = folder.appendingPathComponent("widget.json")
        store.removeObject(forKey: "presence")
        do {
            if token.isEmpty {
                if FileManager.default.fileExists(atPath: file.path) { try FileManager.default.removeItem(at: file) }
            } else {
                guard endpoint.hasPrefix("https://") else {call.reject("Требуется HTTPS"); return}
                let data = try JSONSerialization.data(withJSONObject: ["url":endpoint, "token":token])
                try data.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
                var flags = URLResourceValues()
                flags.isExcludedFromBackup = true
                try file.setResourceValues(flags)
            }
            WidgetCenter.shared.reloadTimelines(ofKind: "OurPlace")
            call.resolve()
        } catch { call.reject("Запись настроек виджета недоступна") }
    }
    @objc func sync(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if let info = call.getObject("info"),
               let folder = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: self.group),
               FileManager.default.fileExists(atPath: folder.appendingPathComponent("widget.json").path),
               let value = try? JSONSerialization.data(withJSONObject: info) {
                UserDefaults(suiteName: self.group)?.set(value, forKey: "presence")
                let state = (info["state"] as? String ?? "") + (info["status"] as? String ?? "")
                if self.lastState != state {
                    self.lastState = state
                    WidgetCenter.shared.reloadTimelines(ofKind: "OurPlace")
                }
            }
            let requested = call.getBool("active") ?? false
            guard requested != self.active else { call.resolve();return }
            let session = AVAudioSession.sharedInstance()
            do {
                if requested {
                    try session.setCategory(.playAndRecord, mode: .voiceChat, options: [.allowBluetooth, .defaultToSpeaker])
                    try session.setActive(true)
                } else {
                    try session.setActive(false, options: [.notifyOthersOnDeactivation])
                }
                self.active = requested
                call.resolve()
            } catch { call.reject("Аудиосессия недоступна") }
        }
    }
}
