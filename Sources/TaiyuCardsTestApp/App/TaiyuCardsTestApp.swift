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

/// Z69 原生玻璃底部 Tab 栏：iOS 26+ 使用原生 Liquid Glass (GlassEffectContainer + 外层 glassEffect(.regular) + 透镜 glassEffect(.clear.interactive()))，
/// iOS 16–25 使用 .ultraThinMaterial 兜底；支持按住连续横向拖动预览、逐格轻震、松手落位切换，纵向起手不劫持滚动。
private struct NativeGlassTabBar: View {
    @ObservedObject var bridge: NativeBridge
    @Environment(\.colorScheme) private var systemScheme
    @Environment(\.accessibilityReduceTransparency) private var reduceTransparency
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    @Namespace private var tabGlassNS
    @State private var isDragging = false
    @State private var dragIndex: CGFloat = 0
    @State private var lastHapticIndex: Int = -1
    @State private var suppressTapUntil: Date = .distantPast
    @State private var dragAnchorOffset: CGFloat = 0 // 抓边缘拖动时保留抓取偏移，零跳位
    @State private var popIndex: Int = -1 // 点击/松手图标回弹（对齐网页 tabIconPop）
    @State private var popTrigger: Int = 0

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

    @ViewBuilder
    private func withGlassContainer<Content: View>(@ViewBuilder content: () -> Content) -> some View {
        if #available(iOS 26.0, *), !reduceTransparency {
            GlassEffectContainer(spacing: 8) {
                content()
            }
        } else {
            content()
        }
    }

    var body: some View {
        GeometryReader { geo in
            let barW = max(geo.size.width, 1)
            let pad: CGFloat = 6
            let gap: CGFloat = 4
            let slotW = max((barW - pad * 2 - gap * CGFloat(items.count - 1)) / CGFloat(items.count), 1)
            let useNativeLiquidGlass: Bool = {
                if #available(iOS 26.0, *), !reduceTransparency { return true }
                return false
            }()
            let lensW = (useNativeLiquidGlass && isDragging) ? slotW + 6 : slotW
            let lensH: CGFloat = (useNativeLiquidGlass && isDragging) ? 58 : 54
            let lensX = pad + displayProgress * (slotW + gap) - (lensW - slotW) / 2

            withGlassContainer {
            ZStack(alignment: .leading) {
                // 选中滑块 / 原生 iOS 26+ Liquid Glass 透明液态透镜（真原生放大折射，非手绘描边/scale 模拟）
                lensView(width: lensW, height: lensH)
                    .scaleEffect(
                        x: (!useNativeLiquidGlass && isDragging) ? 1.10 : 1.0,
                        y: (!useNativeLiquidGlass && isDragging) ? 1.14 : 1.0,
                        anchor: .center
                    )
                    .offset(x: lensX)
                    .zIndex(0)
                    .animation(reduceMotion ? nil : .spring(response: 0.22, dampingFraction: 0.76), value: isDragging)

                HStack(spacing: gap) {
                    ForEach(Array(items.enumerated()), id: \.element.id) { idx, item in
                        let selected = idx == previewIndex
                        Button {
                            guard !isDragging, Date() >= suppressTapUntil else { return } /* 拖动松手后 Button 可能补发 tap，350ms 内吞掉防二次切页 */
                            if idx != activeIndex {
                                bridge.triggerSelectionHaptic()
                            }
                            popIndex = idx
                            popTrigger += 1
                            withAnimation(reduceMotion ? nil : .spring(response: 0.32, dampingFraction: 0.84)) {
                                bridge.selectTabFromNative(item.id)
                            }
                        } label: {
                            ZStack(alignment: .topTrailing) {
                                VStack(spacing: 2) {
                                    tabIconImage(systemName: item.systemImage, selected: selected, popping: popIndex == idx && selected, trigger: (popIndex == idx && selected) ? popTrigger : 0)
                                        .onChange(of: popIndex) { v in
                                            if v == idx {
                                                DispatchQueue.main.asyncAfter(deadline: .now() + 0.26) {
                                                    if popIndex == idx { popIndex = -1 }
                                                }
                                            }
                                        }
                                    Text(item.title)
                                        .font(.system(size: 11, weight: .bold))
                                        .lineLimit(1)
                                        .offset(y: (popIndex == idx && selected) ? -1 : 0)
                                        .animation(reduceMotion ? nil : .spring(response: 0.28, dampingFraction: 0.62), value: popIndex)
                                }
                                .frame(maxWidth: .infinity, minHeight: 54)
                                .foregroundStyle(selected
                                    ? (isDark ? Color(red: 10/255, green: 132/255, blue: 1.0) : Color(red: 0/255, green: 122/255, blue: 1.0))
                                    : (isDark ? Color.white.opacity(0.72) : Color(red: 60/255, green: 60/255, blue: 67/255).opacity(0.78)))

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
                .zIndex(1) // 图标文字永远在透镜之上，不被玻璃折射采样
            }
            .frame(height: 66)
            .background(capsuleBackground)
            .contentShape(Capsule())
            .simultaneousGesture(
                DragGesture(minimumDistance: 6, coordinateSpace: .local)
                    .onChanged { value in
                        let dx = value.translation.width
                        let dy = value.translation.height
                        let step = max(slotW + gap, 1)
                        let currentFinger = (value.location.x - pad - slotW / 2) / step
                        if !isDragging {
                            // 纵向起手不劫持；横向意图明确才进入 Tab 拖动
                            guard abs(dx) > abs(dy) && abs(dx) >= 6 else { return }
                            let startFinger = (value.startLocation.x - pad - slotW / 2) / step
                            // 抓在当前格（含边缘 0.55 容差）保留抓取偏移，从零跳位起拖；抓其他格则先滑向手指再连续跟手
                            if abs(startFinger - CGFloat(activeIndex)) <= 0.55 {
                                dragAnchorOffset = CGFloat(activeIndex) - startFinger
                            } else {
                                dragAnchorOffset = 0
                            }
                            dragIndex = min(max(currentFinger + dragAnchorOffset, 0), CGFloat(items.count - 1))
                            isDragging = true
                            lastHapticIndex = min(max(Int(round(dragIndex)), 0), items.count - 1)
                            bridge.prepareSelectionHaptic()
                            return
                        }
                        let raw = currentFinger + dragAnchorOffset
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
                        // 统一单一弹簧同步落位与切页，杜绝双弹簧回弹
                        let finish = {
                            if targetIdx != activeIndex {
                                bridge.selectTabFromNative(items[targetIdx].id)
                                popIndex = targetIdx
                                popTrigger += 1
                            }
                            dragIndex = CGFloat(targetIdx)
                            isDragging = false
                            lastHapticIndex = -1
                        }
                        if reduceMotion {
                            finish()
                        } else {
                            withAnimation(.spring(response: 0.32, dampingFraction: 0.84)) {
                                finish()
                            }
                        }
                    }
            )
            .animation((reduceMotion || isDragging || !bridge.tabVisible) ? nil : .spring(response: 0.32, dampingFraction: 0.84), value: activeIndex)
            }
        }
        .frame(maxWidth: 460)
        .frame(height: 66)
        .onChange(of: bridge.tabVisible) { visible in
            if visible {
                // 键盘收起/Tab 恢复显示：无动画钉死到当前选中位，杜绝滑块飘移、残留拖动或图标误弹
                var t = Transaction()
                t.disablesAnimations = true
                withTransaction(t) {
                    isDragging = false
                    dragAnchorOffset = 0
                    lastHapticIndex = -1
                    popIndex = -1
                    dragIndex = CGFloat(activeIndex)
                }
            } else {
                isDragging = false
                dragAnchorOffset = 0
                lastHapticIndex = -1
                popIndex = -1
            }
        }
    }

    private var blueTint: Color {
        isDark ? Color(red: 10/255, green: 132/255, blue: 1.0) : Color(red: 0/255, green: 122/255, blue: 1.0)
    }

    @ViewBuilder
    private func tabIconImage(systemName: String, selected: Bool, popping: Bool, trigger: Int) -> some View {
        let base = Image(systemName: systemName)
            .font(.system(size: 17, weight: selected ? .semibold : .medium))
            .scaleEffect(popping ? 1.15 : 1.0)
            .offset(y: popping ? -1.5 : 0)
            .animation(reduceMotion ? nil : .spring(response: 0.26, dampingFraction: 0.56), value: popping)
        if #available(iOS 17.0, *), !reduceMotion {
            base.symbolEffect(.bounce.up, value: trigger)
        } else {
            base
        }
    }

    @ViewBuilder
    private func lensView(width: CGFloat, height: CGFloat) -> some View {
        if reduceTransparency {
            Capsule()
                .fill(Color.primary.opacity(0.10))
                .frame(width: width, height: height)
        } else if #available(iOS 26.0, *), isDragging {
            // Z82 三修：真 Liquid Glass 只在拖动时启用（拖动放大折射是需求）。
            // 1.0.47 真机：外层玻璃去掉后未选中四格已清晰，唯独选中格仍竖向拉长——
            // 静止时 .clear 透镜的强折射把正下方选中图标文字拉长，clear 是折射最强的一档。
            // 静止改纯色胶囊零折射（见下分支），点击滑块+回弹动画不变。
            // frame 放在 glassEffect 之前，玻璃形状尺寸与透镜一致，不吃容器提议尺寸。
            Capsule()
                .fill(.clear)
                .frame(width: width, height: height)
                .glassEffect(.clear.interactive(), in: Capsule())
                .glassEffectID("tabLens", in: tabGlassNS)
        } else if #available(iOS 26.0, *) {
            // 静止选中胶囊：纯色面+细描边，零折射，选中图标文字保持清晰不变形
            Capsule()
                .fill(isDark ? Color.white.opacity(0.16) : Color.white.opacity(0.96))
                .overlay(
                    Capsule().strokeBorder(
                        isDark ? Color.white.opacity(0.20) : Color.black.opacity(0.05),
                        lineWidth: 0.75)
                )
                .shadow(color: Color.black.opacity(isDark ? 0.30 : 0.08), radius: 5, x: 0, y: 2)
                .frame(width: width, height: height)
        } else {
            let restingFill = isDark ? Color.white.opacity(0.14) : Color.white.opacity(0.86)
            let draggingFill = isDark ? Color.white.opacity(0.08) : Color.white.opacity(0.32)
            Capsule()
                .fill(isDragging ? draggingFill : restingFill)
                .overlay(
                    Capsule()
                        .strokeBorder(
                            LinearGradient(
                                colors: [Color.white.opacity(isDragging ? 0.85 : 0.72), Color.white.opacity(0.18)],
                                startPoint: .top,
                                endPoint: .bottom
                            ),
                            lineWidth: isDragging ? 1.2 : 0.8
                        )
                )
                .shadow(color: Color.black.opacity(isDragging ? 0.16 : 0.08), radius: isDragging ? 10 : 5, x: 0, y: isDragging ? 4 : 2)
                .frame(width: width, height: height)
        }
    }

    @ViewBuilder
    private var capsuleBackground: some View {
        if reduceTransparency {
            Capsule()
                .fill(isDark ? Color(white: 0.14) : Color(white: 0.96))
                .overlay(Capsule().strokeBorder(Color.primary.opacity(0.12), lineWidth: 0.75))
        } else if #available(iOS 26.0, *) {
            // Z81 二修：外层不再叠第二层 glassEffect。Z80 外层 .regular 与内层透镜
            // .clear.interactive() 同在 GlassEffectContainer 内同心重叠，属玻璃叠玻璃，
            // 真机选中透镜发白成实心椭圆、蓝图标文字被竖向放大拉长、未选中整排发白。
            // 只保留透镜一层真 Liquid Glass（拖动放大折射不变），外层改半透明纯色面+描边，
            // 背景中性不变蓝、选中只图标文字蓝。
            Capsule()
                .fill(isDark ? Color(red: 28/255, green: 28/255, blue: 32/255).opacity(0.92)
                             : Color.white.opacity(0.92))
                .overlay(
                    Capsule().strokeBorder(
                        isDark ? Color.white.opacity(0.18) : Color.black.opacity(0.06),
                        lineWidth: 0.75)
                )
        } else {
            Capsule()
                .fill(.ultraThinMaterial)
                .overlay(
                    Capsule()
                        .strokeBorder(Color.white.opacity(isDark ? 0.18 : 0.75), lineWidth: 0.75)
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

                // 键盘弹收期间常驻挂载不销毁：保住 @Namespace/GlassEffectContainer 与选中状态，
                // 并忽略底部键盘安全区避免键盘收起动画途中把 Tab 顶在半空或跳位。
                if bridge.nativeTabActive {
                    NativeGlassTabBar(bridge: bridge)
                        .padding(.horizontal, 10)
                        .padding(.bottom, 10)
                        .opacity(bridge.tabVisible ? 1 : 0)
                        .animation(bridge.tabVisible ? .easeOut(duration: 0.18) : nil, value: bridge.tabVisible) /* Z84: 只恢复方向淡入，隐藏即时不骑键盘上升 */
                        .allowsHitTesting(bridge.tabVisible)
                        .accessibilityHidden(!bridge.tabVisible)
                        .ignoresSafeArea(.keyboard, edges: .bottom)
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
