import SwiftUI
import WidgetKit
import Foundation

struct Snapshot: Codable {
    let name: String
    let avatar: String
    let state: String
    let status: String
    let at: Double
    let since: Double
}

struct Entry: TimelineEntry {
    let date: Date
    let snapshot: Snapshot?
}

struct Provider: TimelineProvider {
    private let group = "group.app.ourplace.together"
    func placeholder(in context: Context) -> Entry { Entry(date: Date(), snapshot: nil) }
    func getSnapshot(in context: Context, completion: @escaping (Entry) -> Void) {
        completion(Entry(date: Date(), snapshot: cached()))
    }
    private func cached() -> Snapshot? {
        guard let data = UserDefaults(suiteName: group)?.data(forKey: "presence") else {return nil}
        return try? JSONDecoder().decode(Snapshot.self, from: data)
    }
    func getTimeline(in context: Context, completion: @escaping (Timeline<Entry>) -> Void) {
        let store = UserDefaults(suiteName: group)
        let finish: (Snapshot?) -> Void = { value in
            let now = Date()
            let entry = Entry(date: now, snapshot: value)
            completion(Timeline(entries: [entry], policy: .after(now.addingTimeInterval(1800))))
        }
        guard let file = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)?.appendingPathComponent("widget.json"),
              let data = try? Data(contentsOf: file),
              let config = try? JSONDecoder().decode([String: String].self, from: data),
              let token = config["token"], let host = config["url"],
              let url = URL(string: host + "/api/widgets/presence"), url.scheme == "https" else {
            finish(nil)
            return
        }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 10)
        request.httpMethod = "POST"
        request.setValue("Bearer " + token, forHTTPHeaderField: "Authorization")
        URLSession.shared.dataTask(with: request) { responseData, response, _ in
            guard (try? Data(contentsOf: file)) == data else {finish(nil);return}
            let code = (response as? HTTPURLResponse)?.statusCode
            if code == 401 || code == 403 {
                store?.removeObject(forKey: "presence")
                try? FileManager.default.removeItem(at: file)
                finish(nil)
            } else if code == 200, let raw = responseData, let value = try? JSONDecoder().decode(Snapshot.self, from: raw) {
                store?.set(raw, forKey: "presence")
                finish(value)
            } else { finish(self.cached()) }
        }.resume()
    }
}

struct RoomView: View {
    let entry: Entry
    private let surface = LinearGradient(colors: [Color(red:0.25,green:0.15,blue:0.23),Color(red:0.11,green:0.09,blue:0.15)], startPoint:.topLeading,endPoint:.bottomTrailing)
    private var heading: String {
        guard let value = entry.snapshot else { return "OurPlace   ✦" }
        return "OurPlace   \(value.avatar) \(value.name)"
    }

    private var label: String {
        entry.snapshot?.state ?? "Подключите виджет в настройках"
    }

    private func caption(_ value: Snapshot) -> String {
        let date = Date(timeIntervalSince1970: value.at / 1000.0)
        let formatter = DateFormatter()
        formatter.dateFormat = "dd.MM HH:mm"
        let timestamp = "На " + formatter.string(from:date)
        guard value.since > 0 else { return timestamp }
        let elapsed: Double = Swift.max(0.0, value.at - value.since)
        let minutes = Int(elapsed / 60000.0)
        return "\(timestamp) · \(minutes) мин"
    }

    @ViewBuilder private var detail: some View {
        if let value = entry.snapshot {
            if !value.status.isEmpty {
                Text(verbatim: value.status).font(Font.caption).lineLimit(2)
            }
            Spacer(minLength: 1)
            Text(verbatim: caption(value))
                .foregroundColor(Color.white.opacity(0.72))
                .font(Font.caption2)
                .lineLimit(2)
        }
    }

    private var content: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(verbatim: heading)
                .font(Font.caption.bold())
                .foregroundColor(Color.pink)
                .lineLimit(1)
            Spacer(minLength: 2)
            Text(verbatim: label).font(Font.headline).lineLimit(2)
            detail
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
        .foregroundColor(Color.white)
        .widgetURL(URL(string: "ourplace://room"))
        .privacySensitive()
    }
    var body: some View {
        if #available(iOS 17.0, *) { content.containerBackground(for: .widget) {surface} }
        else { content.padding().background(surface) }
    }
}
@main
struct OurPlaceWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind:"OurPlace", provider:Provider()) {entry in RoomView(entry:entry)}
            .configurationDisplayName("OurPlace").description("Снимок состояния общей комнаты")
            .supportedFamilies([.systemSmall, .systemMedium])
    }
}
