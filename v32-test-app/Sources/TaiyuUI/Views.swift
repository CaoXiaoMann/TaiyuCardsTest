#if os(iOS)
import SwiftUI
import UIKit
import TaiyuEngine
import TaiyuData
import TaiyuAudio
import TaiyuNetworking

@MainActor
public final class AppStore: ObservableObject {
    @Published public var words: [WordEntry] = []
    @Published public var selectedBook: Int = 8 // 8=750, 48=A1, 32=A2
    @Published public var knownWords: Set<String> = []
    @Published public var wordbook: [WordEntry] = []
    @Published public var onlineCount: Int? = nil
    @Published public var gender: String = "male" // 默认男生口径 ผม/ครับ
    @Published public var typingRoundSize: Int = 10
    @Published public var autoplayEnabled: Bool = false // 默认关可开
    @Published public var screenOffLoopEnabled: Bool = false // 默认关可开
    @Published public var emmaAvailable: Bool = false

    public let audio = AudioManager()
    public let api: ApiClient
    public let isTestEnv: Bool
    public let scenarioSegmentLimit: Int
    private let migrator = RecordMigrator()

    public init(apiBase: String, isTestEnv: Bool, scenarioSegmentLimit: Int) {
        self.api = ApiClient(baseURL: apiBase)
        self.isTestEnv = isTestEnv
        self.scenarioSegmentLimit = scenarioSegmentLimit
        let appSup = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first!
        try? FileManager.default.createDirectory(at: appSup, withIntermediateDirectories: true)
        let updater = DataPackUpdater(appSupportDir: appSup)
        if let pack = updater.loadBundledOrActivePack() {
            self.words = pack.items
        }
        if let rec = migrator.loadNativeRecords() {
            self.knownWords = Set(rec.knownWords)
            self.wordbook = rec.wordbook
            self.gender = rec.gender
        }
    }

    public var currentBookWords: [WordEntry] {
        words.filter { $0.k == selectedBook }
    }

    public var scenarioWords: [WordEntry] {
        let all = words.filter { $0.k == 4 }
        return Array(all.prefix(scenarioSegmentLimit * 90))
    }

    public func markKnown(_ thai: String) {
        knownWords.insert(thai)
    }

    public func toggleWordbook(_ entry: WordEntry) {
        if let idx = wordbook.firstIndex(where: { $0.t == entry.t }) {
            wordbook.remove(at: idx)
        } else {
            wordbook.append(entry)
        }
    }

    public func refreshOnlineAndEmma() async {
        if let p = try? await api.pingPresence() {
            onlineCount = p.onlineCount ?? p.online
        }
        if let e = try? await api.checkEmmaStatus() {
            emmaAvailable = e.available
        }
    }
}

public struct RootTabView: View {
    @StateObject private var store: AppStore

    public init(store: AppStore) {
        _store = StateObject(wrappedValue: store)
    }

    public var body: some View {
        TabView {
            HomeView(store: store)
                .tabItem { Label("学习", systemImage: "book.fill") }
            LookupView(store: store)
                .tabItem { Label("查词", systemImage: "magnifyingglass") }
            TypingPracticeView(store: store)
                .tabItem { Label("练字", systemImage: "keyboard") }
            WordbookView(store: store)
                .tabItem { Label("单词本", systemImage: "bookmark.fill") }
            SettingsView(store: store)
                .tabItem { Label("设置", systemImage: "gearshape.fill") }
        }
        .task { await store.refreshOnlineAndEmma() }
    }
}

public struct HomeView: View {
    @ObservedObject var store: AppStore

    public var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if store.isTestEnv {
                        Text("测试环境 · Sandbox（与正式版隔离）")
                            .font(.caption.bold())
                            .padding(.horizontal, 10).padding(.vertical, 6)
                            .background(Color.orange.opacity(0.2)).cornerRadius(8)
                    }
                    HStack {
                        VStack(alignment: .leading) {
                            Text("Thai Cards").font(.title2.bold())
                            Text("已记住 \(store.knownWords.count) 词 · 口径 \(store.gender == "male" ? "ผม / ครับ" : "ฉัน / ค่ะ")")
                                .font(.subheadline).foregroundStyle(.secondary)
                        }
                        Spacer()
                        if let online = store.onlineCount {
                            Text("在线 \(online) 人")
                                .font(.caption.bold())
                                .padding(.horizontal, 10).padding(.vertical, 6)
                                .background(Color.green.opacity(0.15)).cornerRadius(99)
                        }
                    }

                    Picker("当前词书", selection: $store.selectedBook) {
                        Text("常用750").tag(8)
                        Text("泰语 A1").tag(48)
                        Text("泰语 A2").tag(32)
                    }.pickerStyle(.segmented)

                    LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 12) {
                        NavigationLink("背单词") { WordStudyView(store: store) }.buttonStyle(.borderedProminent).frame(minHeight: 44)
                        NavigationLink("背句子") { SentenceStudyView(store: store) }.buttonStyle(.bordered).frame(minHeight: 44)
                        NavigationLink("情景泰语") { ScenarioView(store: store) }.buttonStyle(.bordered).frame(minHeight: 44)
                        NavigationLink("练字打字") { TypingPracticeView(store: store) }.buttonStyle(.bordered).frame(minHeight: 44)
                    }
                }.padding()
            }.navigationTitle("泰语单词卡")
        }
    }
}

public struct WordStudyView: View {
    @ObservedObject var store: AppStore
    @State private var index = 0

    public var body: some View {
        let list = store.currentBookWords
        VStack(spacing: 16) {
            if let item = list.indices.contains(index) ? list[index] : list.first {
                Text(item.t).font(.system(size: 40, weight: .bold))
                Text(item.r).font(.headline).foregroundStyle(.secondary)
                Text(item.z).font(.body)
                if let ex = item.e, ex.count >= 3 {
                    VStack(spacing: 4) {
                        Text(ex[0]).font(.subheadline)
                        Text(ex[2]).font(.caption).foregroundStyle(.secondary)
                    }.padding().background(Color.secondary.opacity(0.08)).cornerRadius(12)
                }
                HStack(spacing: 12) {
                    Button(store.knownWords.contains(item.t) ? "✓ 已记住" : "✓ 记住了") {
                        store.markKnown(item.t)
                    }.buttonStyle(.borderedProminent).frame(minHeight: 44)
                    Button("下一个") {
                        index = (index + 1) % max(1, list.count)
                    }.buttonStyle(.bordered).frame(minHeight: 44)
                }
            }
        }.padding().navigationTitle("背单词")
    }
}

public struct SentenceStudyView: View {
    @ObservedObject var store: AppStore
    @State private var showRoman = false
    @State private var idx = 0

    public var body: some View {
        let list = store.words.filter { $0.k == 3 }
        VStack(spacing: 16) {
            if let item = list.indices.contains(idx) ? list[idx] : list.first {
                Text(item.t).font(.title2.bold()).onTapGesture { showRoman.toggle() }
                if showRoman { Text(item.r).foregroundStyle(.secondary) }
                Text(item.z)
                Button("下一句") { idx = (idx + 1) % max(1, list.count); showRoman = false }
                    .buttonStyle(.borderedProminent).frame(minHeight: 44)
            }
        }.padding().navigationTitle("背句子")
    }
}

public struct ScenarioView: View {
    @ObservedObject var store: AppStore

    public var body: some View {
        List(store.scenarioWords.prefix(80)) { item in
            VStack(alignment: .leading, spacing: 4) {
                Text(item.t).font(.headline)
                Text("\(item.r) · \(item.z)").font(.caption).foregroundStyle(.secondary)
            }
        }.navigationTitle("情景泰语（\(store.scenarioSegmentLimit)段）")
    }
}

/// 练字键盘隐藏输入框控制器：首次不吊键盘、点单词吊系统泰语键盘、再来一轮直接吊起
private struct HiddenThaiInputField: UIViewRepresentable {
    @Binding var text: String
    @Binding var shouldFocus: Bool

    func makeUIView(context: Context) -> UITextField {
        let tf = UITextField()
        tf.autocorrectionType = .no
        tf.autocapitalizationType = .none
        tf.alpha = 0.01
        tf.addTarget(context.coordinator, action: #selector(Coordinator.changed(_:)), for: .editingChanged)
        return tf
    }

    func updateUIView(_ uiView: UITextField, context: Context) {
        if shouldFocus, !uiView.isFirstResponder {
            DispatchQueue.main.async { uiView.becomeFirstResponder() }
        } else if !shouldFocus, uiView.isFirstResponder {
            DispatchQueue.main.async { uiView.resignFirstResponder() }
        }
        if uiView.text != text { uiView.text = text }
    }

    func makeCoordinator() -> Coordinator { Coordinator(text: $text) }
    final class Coordinator: NSObject {
        var text: Binding<String>
        init(text: Binding<String>) { self.text = text }
        @objc func changed(_ sender: UITextField) { text.wrappedValue = sender.text ?? "" }
    }
}

public struct TypingPracticeView: View {
    @ObservedObject var store: AppStore
    @State private var typed = ""
    @State private var keyboardRaised = false // 首次进入不吊键盘、首题静默
    @State private var roundIndex = 0
    @State private var roundFinished = false

    public var body: some View {
        let pool = Array(store.currentBookWords.prefix(store.typingRoundSize))
        let current = pool.indices.contains(roundIndex) ? pool[roundIndex] : pool.first
        VStack(spacing: 16) {
            HiddenThaiInputField(text: $typed, shouldFocus: $keyboardRaised).frame(width: 1, height: 1)
            if roundFinished {
                Text("本轮完成（仅统计本轮 \(pool.count) 题）").font(.headline)
                Button("再来一轮") {
                    roundIndex = 0; typed = ""; roundFinished = false
                    keyboardRaised = true // 再来一轮直接吊起系统键盘
                }.buttonStyle(.borderedProminent).frame(minHeight: 44)
            } else if let word = current {
                Text(word.t).font(.system(size: 38, weight: .bold))
                    .onTapGesture { keyboardRaised = true }
                Text(word.r).font(.subheadline).foregroundStyle(.secondary)
                Text(word.z).font(.body)
                Text("已输入：\(typed)").font(.caption).foregroundStyle(.secondary)
                Button(roundIndex + 1 >= pool.count ? "完成" : "下一题") {
                    if roundIndex + 1 >= pool.count {
                        roundFinished = true
                        keyboardRaised = false // 进汇总才收起键盘
                    } else {
                        roundIndex += 1; typed = ""
                    }
                }.buttonStyle(.borderedProminent).frame(minHeight: 44)
            }
        }
        .padding()
        .onAppear { keyboardRaised = false }
        .navigationTitle("练字")
    }
}

public struct LookupView: View {
    @ObservedObject var store: AppStore
    @State private var query = ""

    public var body: some View {
        NavigationStack {
            let hits = store.words.filter {
                [8, 48, 32].contains($0.k) &&
                (query.isEmpty || $0.t.contains(query) || $0.z.contains(query) || $0.r.localizedCaseInsensitiveContains(query))
            }.prefix(50)
            List(Array(hits)) { item in
                VStack(alignment: .leading, spacing: 4) {
                    HStack {
                        Text(item.t).font(.headline)
                        Spacer()
                        Text(item.k == 8 ? "常用750" : (item.k == 48 ? "泰语A1" : "泰语A2"))
                            .font(.caption2).foregroundStyle(.secondary)
                    }
                    Text("\(item.r) · \(item.z)").font(.subheadline).foregroundStyle(.secondary)
                }
            }
            .searchable(text: $query, prompt: "查泰语 / 中文 / 罗马音")
            .navigationTitle("查词（\(store.emmaAvailable ? "Emma 实时" : "离线库")）")
        }
    }
}

public struct WordbookView: View {
    @ObservedObject var store: AppStore

    public var body: some View {
        NavigationStack {
            List {
                if store.wordbook.isEmpty {
                    Text("单词本暂无生词，在背单词或查词中添加").foregroundStyle(.secondary)
                } else {
                    ForEach(store.wordbook) { item in
                        VStack(alignment: .leading) {
                            Text(item.t).font(.headline)
                            Text("\(item.r) · \(item.z)").font(.caption).foregroundStyle(.secondary)
                        }
                    }
                }
            }.navigationTitle("单词本（\(store.wordbook.count)）")
        }
    }
}

public struct SettingsView: View {
    @ObservedObject var store: AppStore

    public var body: some View {
        NavigationStack {
            Form {
                Section("学习偏好") {
                    Picker("口径性别", selection: $store.gender) {
                        Text("男生 (ผม/ครับ)").tag("male")
                        Text("女生 (ฉัน/ค่ะ)").tag("female")
                    }
                    Picker("每轮打字数量", selection: $store.typingRoundSize) {
                        ForEach([5, 10, 15, 20], id: \.self) { n in Text("\(n) 题").tag(n) }
                    }
                    Toggle("连播模式（默认关）", isOn: $store.autoplayEnabled)
                    Toggle("熄屏循环（默认关）", isOn: $store.screenOffLoopEnabled)
                }
                Section("订阅与合规") {
                    Text("Apple 自动续期月订阅：¥5.99/月（\(store.isTestEnv ? "Sandbox 测试环境" : "正式环境")）")
                    Text("隐私政策与用户协议 · 账号注销入口")
                }
                if store.isTestEnv {
                    Section("测试环境专属") {
                        Text("测试版独立入口：35 段情景对话 · 后台面板联调")
                    }
                }
            }.navigationTitle("设置")
        }
    }
}

#endif
