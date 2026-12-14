import XCTest
@testable import TaiyuEngine
@testable import TaiyuData

final class ThaiEngineRegressionTests: XCTestCase {
    func testToneRules() {
        XCTAssertEqual(ThaiEngine.computeTone(consClass: .mid, vowelLen: .long, finalType: .none, toneMark: nil), 1)
        XCTAssertEqual(ThaiEngine.computeTone(consClass: .high, vowelLen: .long, finalType: .none, toneMark: nil), 5)
        XCTAssertEqual(ThaiEngine.computeTone(consClass: .lowSingle, vowelLen: .short, finalType: .stop, toneMark: nil), 4)
        XCTAssertEqual(ThaiEngine.computeTone(consClass: .lowPair, vowelLen: .long, finalType: .stop, toneMark: nil), 3)
    }

    func testTypingOrderChao() {
        let units = ThaiEngine.generateTypingOrder("เช้า")
        XCTAssertEqual(units.map(\.char), ["เ", "ช", "้", "า"])
        XCTAssertEqual(units.map(\.role), [.lead, .cons, .tone, .vowel])
    }

    func testRecordMigrationPreservesData() {
        let suite = UserDefaults(suiteName: "taiyu.test.migration.\(UUID().uuidString)")!
        let migrator = RecordMigrator(defaults: suite)
        let res = migrator.migrateIfNeeded(fromLegacyMap: [
            "thai-cards-known-v1": "[\"สวัสดี\",\"ขอบคุณ\"]",
            "thai-cards-typing-stats-v1": "{\"total\":12}",
            "thai-cards-gender-v1": "male"
        ])
        guard case .success(let rec) = res else { return XCTFail("Migration failed") }
        XCTAssertEqual(rec.knownWords.count, 2)
        XCTAssertEqual(rec.typingTotalCount, 12)
        XCTAssertEqual(rec.gender, "male")
    }
}
