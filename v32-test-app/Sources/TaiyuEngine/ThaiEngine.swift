import Foundation

public enum ThaiConsonantClass: String, Codable, Sendable {
    case mid = "中辅音"
    case high = "高辅音"
    case lowPair = "偶低辅音"
    case lowSingle = "奇低辅音"
}

public enum ThaiVowelLength: String, Codable, Sendable {
    case short = "短元音"
    case long = "长元音"
    case special = "特殊元音"
}

public enum ThaiFinalType: String, Codable, Sendable {
    case none = "无尾"
    case stop = "清尾"
    case sonorant = "浊尾"
}

public enum TypingRole: String, Codable, Sendable {
    case lead, cons, vowel, final, tone, none
}

public struct SyllableBreakdown: Codable, Equatable, Sendable {
    public let syllable: String
    public let roman: String
    public let consonantInfo: String
    public let vowelInfo: String
    public let finalInfo: String
    public let toneNumber: Int
    public let toneLabel: String
    public let silentNotes: [String]
}

public struct TypingUnit: Equatable, Sendable {
    public let char: String
    public let role: TypingRole
}

public enum ThaiEngine {
    public static let midConsonants: Set<Character> = ["ก", "จ", "ฎ", "ฏ", "ด", "ต", "บ", "ป", "อ"]
    public static let highConsonants: Set<Character> = ["ข", "ฃ", "ฉ", "ฐ", "ถ", "ผ", "ฝ", "ศ", "ษ", "ส", "ห"]
    public static let lowPairConsonants: Set<Character> = ["ค", "ฅ", "ฆ", "ช", "ซ", "ฌ", "ฑ", "ฒ", "ท", "ธ", "พ", "ฟ", "ภ", "ฮ"]
    public static let lowSingleConsonants: Set<Character> = ["ง", "ญ", "ณ", "น", "ม", "ย", "ร", "ล", "ว", "ฬ"]

    public static let leadingVowels: Set<Character> = ["เ", "แ", "โ", "ใ", "ไ"]
    public static let aboveBelowVowels: Set<Character> = ["ั", "ิ", "ี", "ึ", "ื", "ุ", "ู", "็", "ํ"]
    public static let postVowels: Set<Character> = ["ะ", "า", "ำ", "ๅ"]
    public static let toneMarks: [Character: Int] = ["่": 1, "้": 2, "๊": 3, "๋": 4]
    public static let specialVowels: Set<String> = ["ำ", "ไ", "ใ", "เา", "ฤ", "ฤๅ", "ฦ", "ฦๅ"]

    public static let stopFinals: Set<Character> = ["ก", "ข", "ค", "ฆ", "จ", "ช", "ซ", "ฌ", "ฎ", "ฏ", "ฐ", "ฑ", "ฒ", "ด", "ต", "ถ", "ท", "ธ", "บ", "ป", "พ", "ฟ", "ภ", "ศ", "ษ", "ส"]
    public static let sonorantFinals: Set<Character> = ["ง", "ญ", "ณ", "น", "ม", "ย", "ร", "ล", "ว", "ฬ"]

    public static func consonantClass(_ ch: Character) -> ThaiConsonantClass? {
        if midConsonants.contains(ch) { return .mid }
        if highConsonants.contains(ch) { return .high }
        if lowPairConsonants.contains(ch) { return .lowPair }
        if lowSingleConsonants.contains(ch) { return .lowSingle }
        return nil
    }

    public static func finalType(_ ch: Character?) -> ThaiFinalType {
        guard let ch else { return .none }
        if stopFinals.contains(ch) { return .stop }
        if sonorantFinals.contains(ch) { return .sonorant }
        return .none
    }

    /// 声调推导（严格返回 1–5 数字，1=平调 2=低调 3=降调 4=高调 5=升调）
    public static func computeTone(consClass: ThaiConsonantClass, vowelLen: ThaiVowelLength, finalType: ThaiFinalType, toneMark: Int?) -> Int {
        let isDead = (finalType == .stop) || (finalType == .none && vowelLen == .short)
        if let tm = toneMark {
            switch consClass {
            case .mid:
                return min(5, tm + 1) // ่->2, ้->3, ๊->4, ๋->5
            case .high:
                return tm == 1 ? 2 : (tm == 2 ? 3 : 3)
            case .lowPair, .lowSingle:
                return tm == 1 ? 3 : (tm == 2 ? 4 : 4)
            }
        }
        if !isDead {
            switch consClass {
            case .mid, .lowPair, .lowSingle: return 1
            case .high: return 5
            }
        } else {
            switch consClass {
            case .mid, .high: return 2
            case .lowPair, .lowSingle:
                return vowelLen == .long ? 3 : 4
            }
        }
    }

    public static func toneLabel(_ tone: Int) -> String {
        switch tone {
        case 1: return "发第 1 声 · 平调"
        case 2: return "发第 2 声 · 低调"
        case 3: return "发第 3 声 · 降调"
        case 4: return "发第 4 声 · 高调"
        case 5: return "发第 5 声 · 升调"
        default: return "发第 1 声 · 平调"
        }
    }

    /// 整词打字顺序生成：前置元音 -> 辅音 -> 上/下组合元音与 -ำ -> 声调符 -> 后置元音 -> 尾辅音 -> ์/ๆ
    public static func generateTypingOrder(_ thai: String) -> [TypingUnit] {
        var out: [TypingUnit] = []
        let chars = thai.unicodeScalars.map { Character($0) }
        var i = 0
        while i < chars.count {
            let ch = chars[i]
            if ch == " " { i += 1; continue }
            if leadingVowels.contains(ch) {
                out.append(TypingUnit(char: String(ch), role: .lead))
            } else if toneMarks[ch] != nil {
                out.append(TypingUnit(char: String(ch), role: .tone))
            } else if aboveBelowVowels.contains(ch) || postVowels.contains(ch) {
                out.append(TypingUnit(char: String(ch), role: .vowel))
            } else if ch == "์" || ch == "ๆ" {
                out.append(TypingUnit(char: String(ch), role: .none))
            } else if consonantClass(ch) != nil {
                let isFinal = (i > 0 && (aboveBelowVowels.contains(chars[i - 1]) || toneMarks[chars[i - 1]] != nil))
                out.append(TypingUnit(char: String(ch), role: isFinal ? .final : .cons))
            } else {
                out.append(TypingUnit(char: String(ch), role: .none))
            }
            i += 1
        }
        return out
    }

    public static func analyzeSyllable(_ syl: String, roman: String = "") -> SyllableBreakdown {
        let chars = syl.unicodeScalars.map { Character($0) }
        var initial: Character = "ก"
        var initialFound = false
        var vowelLen: ThaiVowelLength = .long
        var toneMark: Int? = nil
        var finalChar: Character? = nil
        var silentNotes: [String] = []

        for (idx, ch) in chars.enumerated() {
            if let tm = toneMarks[ch] { toneMark = tm }
            if ch == "์", idx > 0 {
                silentNotes.append("\(chars[idx - 1])์ 静音不发音")
            }
            if !initialFound, consonantClass(ch) != nil {
                initial = ch
                initialFound = true
            } else if initialFound, consonantClass(ch) != nil {
                if !(idx + 1 < chars.count && chars[idx + 1] == "์") {
                    finalChar = ch
                }
            }
            if ["ะ", "ั", "ิ", "ึ", "ุ", "็"].contains(ch) { vowelLen = .short }
            if ["ำ", "ไ", "ใ"].contains(ch) { vowelLen = .special }
        }
        if syl == "ๆ" { silentNotes.append("ๆ 重复前一词读音") }

        let cClass = consonantClass(initial) ?? .mid
        let fType = finalType(finalChar)
        let tone = computeTone(consClass: cClass, vowelLen: vowelLen, finalType: fType, toneMark: toneMark)
        let finalLabel = finalChar.map { ch in
            let suffix = (ch == "ร") ? " /-n/ 归 -น 类" : ""
            return "\(fType.rawValue) \(ch)\(suffix)"
        } ?? "无尾"

        return SyllableBreakdown(
            syllable: syl,
            roman: roman,
            consonantInfo: "\(cClass.rawValue) \(initial)",
            vowelInfo: vowelLen.rawValue,
            finalInfo: finalLabel,
            toneNumber: tone,
            toneLabel: toneLabel(tone),
            silentNotes: silentNotes
        )
    }
}
