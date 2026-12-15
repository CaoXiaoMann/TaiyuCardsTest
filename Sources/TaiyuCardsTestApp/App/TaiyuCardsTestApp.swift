import SwiftUI
import UIKit

/// AppDelegate 只做 SwiftUI 拿不到的事：APNs device token 回调转发给 PushManager。
@MainActor
public final class TaiyuAppDelegate: NSObject, UIApplicationDelegate {
    public static weak var bridge: NativeBridge?

    public func application(
        _ application: UIApplication,
        didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data
    ) {
        Self.bridge?.push.didRegister(deviceToken: deviceToken)
    }

    public func application(
        _ application: UIApplication,
        didFailToRegisterForRemoteNotificationsWithError error: Error
    ) {
        Self.bridge?.push.didFailToRegister(error: error)
    }
}

/// Z69 原生全屏一体背景：与网页 --ambient 完全同源（基色 #FBF8F1 / #000000、两团径向光 82%/40% 与 -5%/60%、
/// 0..13% 纯色保护 + 20/27/34/42% 多档缓淡），铺满状态栏与底部安全区，冷启动首帧无闪屏。
private struct NativeAmbientBackground: View {
    let themeSel: String
    @Environment(\.colorScheme) private var systemScheme
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency

    private var isDark: Bool {
        if themeSel == "dark" { return true }
        if themeSel == "light" { return false }
        return systemScheme == .dark
    }

    private var baseColor: Color {
        isDark ? .black : Color(red: 251.0 / 255.0, green: 248.0 / 255.0, blue: 241.0 / 255.0)
    }

    var body: some View {
        GeometryReader { geo in
            let w = max(geo.size.width, 1)
            let h = max(geo.size.height, 1)
            let rx = w * 0.88 * 0.60
            let ry = h * 0.30 * 0.60
            let scaleY = ry / max(rx, 1)

            ZStack {
                baseColor
                if !reduceTransparency {
                    // 光团 1: 82% 40%
                    RadialGradient(
                        gradient: Gradient(colors: [
                            isDark ? Color(red: 1.0, green: 159.0 / 255.0, blue: 10.0 / 255.0).opacity(0.04)
                                   : Color(red: 232.0 / 255.0, green: 118.0 / 255.0, blue: 45.0 / 255.0).opacity(0.08),
                            .clear
                        ]),
                        center: .center,
                        startRadius: 0,
                        endRadius: rx
                    )
                    .scaleEffect(x: 1, y: scaleY, anchor: .center)
                    .position(x: w * 0.82, y: h * 0.40)

                    // 光团 2: -5% 60%
                    RadialGradient(
                        gradient: Gradient(colors: [
                            isDark ? Color(red: 100.0 / 255.0, green: 210.0 / 255.0, blue: 1.0).opacity(0.03)
                                   : Color(red: 11.0 / 255.0, green: 122.0 / 255.0, blue: 85.0 / 255.0).opacity(0.05),
                            .clear
                        ]),
                        center: .center,
                        startRadius: 0,
                        endRadius: rx
                    )
                    .scaleEffect(x: 1, y: scaleY, anchor: .center)
                    .position(x: w * -0.05, y: h * 0.60)

                    // 顶底多档纯色保护渐变（0..13% 纯色，20/27/34/42% 缓淡，底边对称）
                    LinearGradient(
                        stops: [
                            .init(color: baseColor, location: 0.00),
                            .init(color: baseColor, location: 0.13),
                            .init(color: baseColor.opacity(0.85), location: 0.20),
                            .init(color: baseColor.opacity(0.55), location: 0.27),
                            .init(color: baseColor.opacity(0.25), location: 0.34),
                            .init(color: baseColor.opacity(0.00), location: 0.42),
                            .init(color: baseColor.opacity(0.00), location: 0.58),
                            .init(color: baseColor.opacity(0.25), location: 0.66),
                            .init(color: baseColor.opacity(0.55), location: 0.73),
                            .init(color: baseColor.opacity(0.85), location: 0.80),
                            .init(color: baseColor, location: 0.87),
                            .init(color: baseColor, location: 1.00),
                        ],
                        startPoint: .top,
                        endPoint: .bottom
                    )
                }
            }
            .frame(width: w, height: h)
            .drawingGroup()
        }
        .ignoresSafeArea()
    }
}

/// Z69 原生玻璃底部 Tab 栏：iOS 26+ 使用原生 Liquid Glass (GlassEffectContainer + glassEffect(.regular.interactive()))，
/// iOS 16–25 使用 .ultraThinMaterial 兜底；支持按住连续横向拖动预览、逐格轻震、松手落位切换，纵向起手不劫持滚动。
private struct NativeGlassTabBar: View {
    @ObservedObject var bridge: NativeBridge
    @Environment(\.colorScheme) private var systemScheme
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    @State private var isDragging = false
    @State private var dragIndex: CGFloat = 0
    @State private var lastHapticIndex: Int = -1
    @State private var suppressTapUntil: Date = .distantPast

    private struct TabSpec: Identifiable {
        let id: String
        let title: String
        let systemImage: String
    }

    private let items: [TabSpec] = [
        TabSpec(id: "learn", title: "学习", systemImage: "book"),
        TabSpec(id: "search", title: "查词", systemImage: "magnifyingglass"),
        TabSpec(id: "typing", title: "练字", systemImage: "pencil"),
        TabSpec(id: "book", title: "单词本", systemImage: "bookmark"),
        TabSpec(id: "settings", title: "设置", systemImage: "gearshape"),
    ]

    private var isDark: Bool {
        if bridge.themeSel == "dark" { return true }
        if bridge.themeSel == "light" { return false }
        return systemScheme == .dark
    }

    private var activeIndex: Int {
        items.firstIndex(where: { $0.id == bridge.activeTab }) ?? 0
    }

    private var displayProgress: CGFloat {
        isDragging ? dragIndex : CGFloat(activeIndex)
    }

    private var previewIndex: Int {
        min(max(Int(round(displayProgress)), 0), items.count - 1)
    }

    var body: some View {
        GeometryReader { geo in
            let barW = max(geo.size.width, 1)
            let pad: CGFloat = 6
            let gap: CGFloat = 4
            let slotW = max((barW - pad * 2 - gap * CGFloat(items.count - 1)) / CGFloat(items.count), 1)
            let lensX = pad + displayProgress * (slotW + gap)

            ZStack(alignment: .leading) {
                // 选中滑块 / 玻璃透镜
                lensView(width: slotW, height: 54)
                    .offset(x: lensX)

                HStack(spacing: gap) {
                    ForEach(Array(items.enumerated()), id: \.element.id) { idx, item in
                        let selected = idx == previewIndex
                        Button {
                            guard !isDragging, Date() >= suppressTapUntil else { return } /* 拖动松手后 Button 可能补发 tap，350ms 内吞掉防二次切页 */
                            if idx != activeIndex {
                                bridge.triggerSelectionHaptic()
                            }
                            bridge.selectTabFromNative(item.id)
                        } label: {
                            ZStack(alignment: .topTrailing) {
                                VStack(spacing: 2) {
                                    Image(systemName: item.systemImage)
                                        .font(.system(size: 17, weight: selected ? .semibold : .medium))
                                    Text(item.title)
                                        .font(.system(size: 11, weight: .bold))
                                        .lineLimit(1)
                                }
                                .frame(maxWidth: .infinity, minHeight: 54)
                                .foregroundStyle(selected ? (isDark ? Color.white : Color(red: 27/255, green: 27/255, blue: 29/255))
                                                          : (isDark ? Color.white.opacity(0.60) : Color(red: 120/255, green: 113/255, blue: 108/255)))

                                if item.id == "book" && bridge.bookBadgeCount > 0 {
                                    Text("\(bridge.bookBadgeCount)")
                                        .font(.system(size: 10, weight: .heavy).monospacedDigit())
                                        .foregroundStyle(isDark ? Color.black : Color.white)
                                        .padding(.horizontal, 5)
                                        .frame(minWidth: 17, minHeight: 17)
                                        .background(Capsule().fill(isDark ? Color.white : Color(red: 27/255, green: 27/255, blue: 29/255)))
                                        .offset(x: -8, y: 3)
                                }
                            }
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(item.title)
                        .accessibilityAddTraits(selected ? .isSelected : [])
                    }
                }
                .padding(pad)
            }
            .frame(height: 66)
            .background(capsuleBackground)
            .contentShape(Capsule())
            .gesture(
                DragGesture(minimumDistance: 8, coordinateSpace: .local)
                    .onChanged { value in
                        let dx = value.translation.width
                        let dy = value.translation.height
                        if !isDragging {
                            // 纵向起手不劫持；横向意图明确才进入 Tab 拖动
                            guard abs(dx) > abs(dy) && abs(dx) >= 8 else { return }
                            isDragging = true
                            lastHapticIndex = activeIndex
                            bridge.prepareSelectionHaptic()
                        }
                        let raw = (value.location.x - pad - slotW / 2) / max(slotW + gap, 1)
                        let clamped = min(max(raw, 0), CGFloat(items.count - 1))
                        dragIndex = clamped
                        let hover = min(max(Int(round(clamped)), 0), items.count - 1)
                        if hover != lastHapticIndex {
                            lastHapticIndex = hover
                            bridge.triggerSelectionHaptic()
                        }
                    }
                    .onEnded { value in
                        guard isDragging else { return }
                        let outOfBounds = abs(value.location.y - 33) > 90
                        let targetIdx = outOfBounds ? activeIndex : previewIndex
                        suppressTapUntil = Date().addingTimeInterval(0.35)
                        let finish = {
                            isDragging = false
                            lastHapticIndex = -1
                        }
                        if reduceMotion {
                            finish()
                        } else {
                            withAnimation(.spring(response: 0.30, dampingFraction: 0.82)) {
                                finish()
                            }
                        }
                        if targetIdx != activeIndex {
                            bridge.selectTabFromNative(items[targetIdx].id)
                        }
                    }
            )
            .animation(reduceMotion ? nil : .spring(response: 0.34, dampingFraction: 0.84), value: activeIndex)
        }
        .frame(maxWidth: 460)
        .frame(height: 66)
    }

    @ViewBuilder
    private func lensView(width: CGFloat, height: CGFloat) -> some View {
        if reduceTransparency {
            Capsule()
                .fill(isDark ? Color(white: 0.22) : Color.white)
                .frame(width: width, height: height)
        } else if #available(iOS 26.0, *) {
            // 透镜只做 tint 填充，不再叠第二层 glass（玻璃不能采样玻璃，胶囊本体已是 Liquid Glass）
            Capsule()
                .fill(isDark ? Color.white.opacity(0.16) : Color.white.opacity(0.55))
                .overlay(Capsule().strokeBorder(Color.white.opacity(isDark ? 0.20 : 0.65), lineWidth: 0.75))
                .frame(width: width, height: height)
        } else {
            Capsule()
                .fill(isDark ? Color.white.opacity(0.18) : Color.white.opacity(0.86))
                .overlay(
                    Capsule()
                        .strokeBorder(isDark ? Color.white.opacity(0.22) : Color.white.opacity(0.92), lineWidth: 0.75)
                )
                .frame(width: width, height: height)
        }
    }

    @ViewBuilder
    private var capsuleBackground: some View {
        if reduceTransparency {
            Capsule()
                .fill(isDark ? Color(red: 28/255, green: 28/255, blue: 30/255) : Color.white)
                .overlay(Capsule().strokeBorder(isDark ? Color.white.opacity(0.14) : Color.black.opacity(0.08), lineWidth: 0.75))
        } else if #available(iOS 26.0, *) {
            Capsule()
                .fill(.clear)
                .glassEffect(.regular.interactive(), in: Capsule())
        } else {
            Capsule()
                .fill(.ultraThinMaterial)
                .overlay(
                    Capsule()
                        .strokeBorder(isDark ? Color.white.opacity(0.16) : Color.white.opacity(0.75), lineWidth: 0.75)
                )
        }
    }
}

@main
public struct TaiyuCardsTestApp: App {
    @UIApplicationDelegateAdaptor(TaiyuAppDelegate.self) private var appDelegate
    @Environment(\.scenePhase) private var scenePhase
    @StateObject private var bridge: NativeBridge

    public init() {
        let bridge = NativeBridge()
        _bridge = StateObject(wrappedValue: bridge)
        TaiyuAppDelegate.bridge = bridge
    }

    public var body: some Scene {
        WindowGroup {
            ZStack(alignment: .bottom) {
                NativeAmbientBackground(themeSel: bridge.themeSel)

                // 不忽略底部安全区：最后一张卡/页脚不被 Home 条遮挡，键盘弹收安全区正常
                WebViewContainer(bridge: bridge)

                if bridge.nativeTabActive && bridge.tabVisible {
                    NativeGlassTabBar(bridge: bridge)
                        .padding(.horizontal, 10)
                        .padding(.bottom, 10)
                        .transition(.opacity)
                }
            }
            .preferredColorScheme(bridge.preferredColorScheme)
            .onChange(of: scenePhase) { phase in
                if phase == .active {
                    bridge.updater.checkAndDownload()
                }
            }
        }
    }
}
