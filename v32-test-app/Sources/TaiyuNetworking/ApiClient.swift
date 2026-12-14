import Foundation
import StoreKit

public struct PresenceResponse: Codable, Sendable {
    public let ok: Bool?
    public let onlineCount: Int?
    public let online: Int?
    public let mode: String?

    enum CodingKeys: String, CodingKey {
        case ok, online, mode
        case onlineCount = "online_count"
    }
}

public struct EmmaStatusResponse: Codable, Sendable {
    public let available: Bool
    public let voice: String?
    public let activeProvider: String?

    enum CodingKeys: String, CodingKey {
        case available, voice
        case activeProvider = "active_provider"
    }
}

public final class ApiClient: @unchecked Sendable {
    public let baseURL: String
    public var authToken: String?

    public init(baseURL: String, authToken: String? = nil) {
        self.baseURL = baseURL.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        self.authToken = authToken
    }

    public func pingPresence() async throws -> PresenceResponse {
        guard let url = URL(string: "\(baseURL)/api/presence/ping") else { throw URLError(.badURL) }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if let tok = authToken { req.setValue("Bearer \(tok)", forHTTPHeaderField: "Authorization") }
        req.httpBody = Data(#"{"dedup":"ip_hash"}"#.utf8)
        let (data, _) = try await URLSession.shared.data(for: req)
        return try JSONDecoder().decode(PresenceResponse.self, from: data)
    }

    public func checkEmmaStatus() async throws -> EmmaStatusResponse {
        guard let url = URL(string: "\(baseURL)/api/tts/emma/status") else { throw URLError(.badURL) }
        let (data, _) = try await URLSession.shared.data(from: url)
        return try JSONDecoder().decode(EmmaStatusResponse.self, from: data)
    }

    public func verifyAppleTransaction(jws: String) async throws -> Bool {
        guard let url = URL(string: "\(baseURL)/api/pay/apple/verify") else { throw URLError(.badURL) }
        var req = URLRequest(url: url)
        req.httpMethod = "POST"
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        if let tok = authToken { req.setValue("Bearer \(tok)", forHTTPHeaderField: "Authorization") }
        req.httpBody = try JSONEncoder().encode(["signed_transaction_info": jws])
        let (_, res) = try await URLSession.shared.data(for: req)
        return (res as? HTTPURLResponse)?.statusCode == 200
    }
}
