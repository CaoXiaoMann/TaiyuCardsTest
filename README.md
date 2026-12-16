# 泰语单词卡 · Swift 原生壳（正式 App，2026-12-14 Cao 定直接覆盖正式版）

- App 名：Thai Cards；Bundle ID：`com.xiaoman.taiyu.cards`（正式，装上覆盖旧正式 App）
- 版本：1.0.53 (54)；交付文件名：`ThaiCards.ipa`；包内正式 Z106 内容（20261216-106） + assets + logo（AppIcon/），热更新吃正式 manifest
- 旧测试身份（.test bundle / 测试后端 / C73 内容）已全部换掉。

---

# 泰语单词卡 · 测试版 Swift 原生壳（仅测试环境，与正式隔离）

整理日期：2026-12-14。Cao 定：App 用 Swift 写、Web 单独维护，先优化测试服换 Swift，正式不变。
本目录是测试壳源码，**未打包 IPA**（非必要不打包），**未在 Xcode 编译、未真机验证**（本机无 Xcode/Swift 工具链），逐项见验收清单。

- Bundle ID：`com.xiaoman.taiyu.cards.test`（正式 `com.xiaoman.taiyu.cards`）
- 后端：`https://taiyu-cards-api-test.wangdelei1997.workers.dev`（测试 Worker）
- 热更新清单：`https://taiyu-offline-test.pages.dev/manifest.json`（不吃正式 manifest）
- 内购：StoreKit 2 沙盒，`com.xiaoman.taiyu.cards.pro.monthly`，¥5.99/月，沙盒不真实扣费
- 学习界面/发音引擎/词书数据复用测试版网页，不在 Swift 重写

## 源码结构

```
Sources/TaiyuCardsTestApp/
  App/           入口 + AppDelegate（APNs token 转发）
  Config/        测试环境配置、热更新目录
  Web/           WKWebView：热更新目录→包内→诚实占位
  Bridge/        网页→原生分发（6 handler）；原生→网页 JSON 安全回调
  Audio/         真下载+缓存+保调变速（0.65/0.85，pitch=0）
  Store/         购买/恢复，服务端验签通过才解锁
  Push/          权限→APNs 注册→token 上报测试后端
  Update/        manifest 检查/下载/sha256 校验/原子切换
  Keyboard/      键盘 frame 报给网页（__taiyuKeyboard）
  LiveActivity/  灵动岛启动/更新/结束（占位，见卡点）
Xcode/           project.yml（XcodeGen）、TaiyuCardsTest.storekit（沙盒配置）
Resources/       测试版 C73 index.html 已放进包（1,371,971 字节，assets/ 未进包，断网不完整，见 Resources/README.md）
Package.swift    SPM 定义（iOS 16+）
```

## 桥接契约（与测试版网页已登记名字对齐）

网页 → 原生 `window.webkit.messageHandlers.<name>.postMessage({...})`：

| handler | 参数 | 说明 |
|---|---|---|
| taiyuAudio | `{action:"play", id:number, url, rate}` / `{action:"stop"}` | id 必须数字 |
| taiyuAudioDiag | `{}` | 回报壳/内容版本 |
| taiyuPurchase | `{action:"buy"\|"restore", token?:登录token}` | 无 token 只交 JWS，不解锁 |
| taiyuUpdate | `{action:"check"}` | 查测试 manifest |
| taiyuPush | `{action:"register", token?, remindHour?:0-23}` | 默认关，显式调才弹权限 |
| taiyuLiveActivity | `{action:"start"\|"update"\|"end", title?, detail?, progress?}` | 占位 |

原生 → 网页（已登记全局，新增 `__taiyuKeyboard` 一个，未登记时静默）：
`__taiyuNativeAudioEvent({type:"start"|"end"|"fail", id:number})`、
`__taiyuNativeAudioDiag({ok, source, env, shellVersion, contentVersion})`、
`__taiyuUpdateStatus({state, progress, currentVersion, lastCheck, …})`（state 对齐网页文案：downloading/upToDate/readyToApply/shellTooOld/failed/deferredCellular；购买/推送/灵动岛附加字段也走这里）、
`__taiyuAppleTxJws`（待送验）、`__taiyuProUnlocked({})`（仅验签通过后）、`__taiyuKeyboard({visible, height})`。

## 本批修掉的骨架问题

1. 音频：旧版不下载不播放、id 发字符串被网页丢弃。现真下载+磁盘缓存+保调播放，数字 id 回报 start/end/fail，stop/来电打断齐全，`.ambient` 尊重静音开关。
2. 购买：旧版成功直接解锁。现测试后端 `/api/pay/apple/verify` 验签通过才解锁，恢复走 `/api/pay/apple/restore`，未登录只交 JWS，JWS 不再拼字符串进 JS。
3. 推送：旧版只请求权限。现权限→注册 APNs→token 上报 `/api/push/register`，点击回报路由。
4. manifest：旧版只回显。现真拉取、比版本、下载+sha256、原子切换、蜂窝大包延后。
5. WebView：加载优先级+占位页、底部安全区不忽略、handler 弱引用、卸载注销。

## manifest 期望格式（服务端待发布）

```json
{ "version": "C72", "minShellVersion": "0.1.0",
  "files": [ { "path": "index.html", "url": "https://…/index.html", "sha256": "<hex>", "size": 123456 } ] }
```

现测试后端只有离线包 packs 形态，内容清单未发布到 taiyu-offline-test；发布前 taiyuUpdate 回报 failed 保留旧版，不假装成功。

## 验收清单（真机/Xcode 才能勾，本批全未勾）

- [ ] Mac 上 XcodeGen 生成工程、编译通过（本机无工具链，只做了静态自查）
- [ ] 包内 index.html 打开，断网可开，底部留白完整
- [ ] 五档宽度 320/360/390/393/430 不重叠不裁切，左滑返回、深浅色跟随
- [ ] 点下一个自动发音、手动发音、慢速 0.65 保调、例句 0.85、静音不发音
- [ ] 练字首题不发音不吊键盘，点单词吊键盘后发音，点发音/切题键盘不收起，进汇总才收
- [ ] 沙盒购买/恢复/取消/待审批，验签通过才解锁，未登录不解锁
- [ ] 推送真机授权、token 上报、收到提醒、点击跳转（需 APNs 密钥）
- [ ] manifest 发布后查更新、进度、sha256、重启生效、失败保留旧版
- [ ] 灵动岛加 Widget Extension 后 14 Pro+ 真机显示/更新/结束
- [ ] 正式零改动：正式 manifest/后端/包未被测试壳引用

## 2026-12-14 静态编译审计（无 Xcode，只静态查，未编译验证）

修掉：灵动岛 ActivityContent 是 iOS 16.2 API（guard 原写 16.1，部署目标 16.0 下编译不过）；
project.yml SWIFT_VERSION 原写 5.9（语言模式只有 5.0/6.0 档位）改 5.0、空启动图键改 UILaunchScreen；
AppDelegate/弱 handler 标 @MainActor 对齐现行 SDK 协议隔离；Keyboard/Store 的 deinit
碰 MainActor 属性改 token/task 盒（Swift 6 报错点）；购买/恢复并发闸 + 服务端验签通过才
finish 交易；推送 delegate 改 init 即挂（冷启动点通知不丢）；manifest 版本号/path
防穿越、下载只许 https、sha256 必填、哈希移出 MainActor、失败清 staging；
音频 rate 防 NaN、临时文件清理、扩展名收敛；JS 回调函数名标识符校验；
灵动岛重复 start 改更新已有、无活动 update/end 如实报 error、progress 收敛。

仍未验证（须 Mac/Xcode/真机）：全部文件实际编译与警告、SPM library 含 @main 的链接行为、
XcodeGen 生成工程与 .storekit 路径、音频采样率切换与 .ambient+.spokenAudio 组合、
键盘浮动/分屏高度变化、Transaction.updates 重投时网页送验幂等（无 finish 桥）、
旧内容版本目录清理、iOS 16.0/16.1 上灵动岛回 unsupported 的网页表现。

## 剩余卡点

1. Xcode 真机证据：需 Mac+Xcode 或外部开发方回包附证据。
2. 包内已放测试版 C73 index.html（与空间源树同版）；assets/（词库/引擎/字体约 20MB 非音频、音频约 162MB）未进包，需拍板全量进包/只进非音频/靠测试 manifest 热更新。C73 内 10 处正式域名引用待源树新 C 版清理。
3. 测试 manifest 未按上格式发布。
4. APNs 密钥注入测试后端（安全页）+ 开发者账号推送能力。
5. App Store Connect 沙盒账号与订阅商品（.storekit 只能验本地流程）。
6. 灵动岛 Widget Extension 未建。
7. 网页侧传登录 token、登记 `__taiyuKeyboard`（不登记不报错）。
