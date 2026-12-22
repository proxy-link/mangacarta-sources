import Foundation
import CryptoKit


enum JSONValue: Equatable, Sendable {
    case null
    case bool(Bool)
    case int(Int)
    case double(Double)
    case string(String)
    case array([JSONValue])
    case object([String: JSONValue])
}

extension JSONValue: Decodable {

    init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() {
            self = .null
        } else if let flag = try? container.decode(Bool.self) {
            self = .bool(flag)
        } else if let integer = try? container.decode(Int.self) {
            self = .int(integer)
        } else if let number = try? container.decode(Double.self) {
            self = .double(number)
        } else if let string = try? container.decode(String.self) {
            self = .string(string)
        } else if let items = try? container.decode([JSONValue].self) {
            self = .array(items)
        } else {
            self = .object(try container.decode([String: JSONValue].self))
        }
    }

    struct ParseFailure: Error, Equatable {
        let reason: String
    }

    init(parsing data: Data) throws {
        do {
            self = try JSONDecoder().decode(JSONValue.self, from: data)
        } catch {
            throw ParseFailure(reason: error.localizedDescription)
        }
    }
}

extension JSONValue: Encodable {

    func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .null: try container.encodeNil()
        case .bool(let flag): try container.encode(flag)
        case .int(let integer): try container.encode(integer)
        case .double(let number): try container.encode(number)
        case .string(let string): try container.encode(string)
        case .array(let items): try container.encode(items)
        case .object(let dictionary): try container.encode(dictionary)
        }
    }
}

extension JSONValue {

    var objectValue: [String: JSONValue]? {
        if case .object(let dictionary) = self { return dictionary }
        return nil
    }

    var arrayValue: [JSONValue]? {
        if case .array(let items) = self { return items }
        return nil
    }

    var stringValue: String? {
        if case .string(let string) = self { return string }
        return nil
    }
}


struct RepositoryPublicKey: Hashable, Sendable {
    let encoded: String
    private let raw: Data

    init?(encoded: String) {
        guard let raw = CanonicalBase64URL.decode(encoded, byteCount: 32),
              !Self.isSmallOrder(raw),
              (try? Curve25519.Signing.PublicKey(rawRepresentation: raw)) != nil else { return nil }
        self.encoded = encoded
        self.raw = raw
    }

    var fingerprint: String {
        SHA256.hash(data: raw).map { byte in
            let hex = String(byte, radix: 16)
            return byte < 16 ? "0" + hex : hex
        }.joined()
    }

    var shortFingerprint: String {
        let full = fingerprint
        return full.prefix(8) + "…" + full.suffix(8)
    }

    func verifies(_ signature: RepositorySignature, over message: Data) -> Bool {
        guard let key = try? Curve25519.Signing.PublicKey(rawRepresentation: raw) else { return false }
        return key.isValidSignature(signature.raw, for: message)
    }

    private static func isSmallOrder(_ raw: Data) -> Bool {
        var bytes = [UInt8](raw)
        bytes[31] &= 0x7f
        return smallOrderEncodings.contains(bytes)
    }

    private static let smallOrderEncodings: Set<[UInt8]> = [
        [UInt8](repeating: 0, count: 32),
        [1] + [UInt8](repeating: 0, count: 31),
        [0x26, 0xe8, 0x95, 0x8f, 0xc2, 0xb2, 0x27, 0xb0, 0x45, 0xc3, 0xf4, 0x89, 0xf2, 0xef, 0x98, 0xf0,
         0xd5, 0xdf, 0xac, 0x05, 0xd3, 0xc6, 0x33, 0x39, 0xb1, 0x38, 0x02, 0x88, 0x6d, 0x53, 0xfc, 0x05],
        [0xc7, 0x17, 0x6a, 0x70, 0x3d, 0x4d, 0xd8, 0x4f, 0xba, 0x3c, 0x0b, 0x76, 0x0d, 0x10, 0x67, 0x0f,
         0x2a, 0x20, 0x53, 0xfa, 0x2c, 0x39, 0xcc, 0xc6, 0x4e, 0xc7, 0xfd, 0x77, 0x92, 0xac, 0x03, 0x7a],
        [0xec] + [UInt8](repeating: 0xff, count: 30) + [0x7f],
        [0xed] + [UInt8](repeating: 0xff, count: 30) + [0x7f],
        [0xee] + [UInt8](repeating: 0xff, count: 30) + [0x7f]
    ]
}

struct RepositorySignature: Equatable, Sendable {
    fileprivate let raw: Data

    init?(encoded: Data) {
        guard encoded.count == 86, let text = String(bytes: encoded, encoding: .utf8) else { return nil }
        self.init(encoded: text)
    }

    init?(encoded: String) {
        guard let raw = CanonicalBase64URL.decode(encoded, byteCount: 64) else { return nil }
        self.raw = raw
    }
}

struct RepositoryRotationStatement: Equatable, Sendable {
    let previousKey: RepositoryPublicKey
    let replacement: RepositoryPublicKey
    let reason: String

    var signedPayload: Data {
        Data(("{\"publicKey\":" + Self.jsonString(previousKey.encoded)
            + ",\"replacement\":" + Self.jsonString(replacement.encoded)
            + ",\"reason\":" + Self.jsonString(reason) + "}").utf8)
    }

    private static func jsonString(_ text: String) -> String {
        var result = "\""
        for scalar in text.unicodeScalars {
            switch scalar.value {
            case 0x22: result += "\\\""
            case 0x5c: result += "\\\\"
            case 0x08: result += "\\b"
            case 0x09: result += "\\t"
            case 0x0a: result += "\\n"
            case 0x0c: result += "\\f"
            case 0x0d: result += "\\r"
            case 0..<0x20:
                let hex = String(scalar.value, radix: 16)
                result += "\\u" + String(repeating: "0", count: 4 - hex.count) + hex
            default: result.unicodeScalars.append(scalar)
            }
        }
        return result + "\""
    }
}

private enum CanonicalBase64URL {
    static func decode(_ text: String, byteCount: Int) -> Data? {
        let standard = text.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        let padding = String(repeating: "=", count: (4 - standard.utf8.count % 4) % 4)
        guard let data = Data(base64Encoded: standard + padding), data.count == byteCount else { return nil }
        guard encode(data) == text else { return nil }
        return data
    }

    private static func encode(_ data: Data) -> String {
        data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }
}

struct Failure: Error { let message: String }
func require(_ condition: Bool, _ message: String) throws {
    if !condition { throw Failure(message: message) }
}
func encode(_ data: Data) -> String {
    data.base64EncodedString().replacingOccurrences(of: "+", with: "-")
        .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
}
func digest(_ data: Data) -> String { SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined() }
func string(_ object: [String: JSONValue], _ key: String) throws -> String {
    guard case .string(let value) = object[key] else { throw Failure(message: "Missing string: " + key) }
    return value
}
func integer(_ object: [String: JSONValue], _ key: String) throws -> Int {
    guard case .int(let value) = object[key], value > 0, value <= 9007199254740991 else {
        throw Failure(message: "Invalid positive safe integer: " + key)
    }
    return value
}
func object(_ value: JSONValue) throws -> [String: JSONValue] {
    guard case .object(let value) = value else { throw Failure(message: "Expected object") }
    return value
}
func keys(_ value: [String: JSONValue], _ allowed: Set<String>) throws {
    try require(Set(value.keys).isSubset(of: allowed), "Unknown metadata key")
}
func publicKey(_ text: String) throws -> RepositoryPublicKey {
    guard let key = RepositoryPublicKey(encoded: text) else { throw Failure(message: "Invalid public key") }
    return key
}
func canonicalPath(_ path: String) -> URL {
    URL(fileURLWithPath: path).standardizedFileURL.resolvingSymlinksInPath()
}
func insideCheckout(_ url: URL) -> Bool {
    var cursor = url
    while cursor.path != "/" {
        if FileManager.default.fileExists(atPath: cursor.appendingPathComponent(".git").path) { return true }
        cursor.deleteLastPathComponent()
    }
    return false
}
func privateKey(_ path: String) throws -> Curve25519.Signing.PrivateKey {
    let url = canonicalPath(path)
    try require(!insideCheckout(url) && !insideCheckout(URL(fileURLWithPath: path).standardizedFileURL), "Key files must be outside every checkout")
    // Do not include underlying errors: some errors include paths or file contents.
    guard let bytes = try? Data(contentsOf: url), bytes.count == 32,
          let key = try? Curve25519.Signing.PrivateKey(rawRepresentation: bytes) else {
        throw Failure(message: "Cannot read private key file")
    }
    return key
}
func metadata(_ bytes: Data, signed: Bool) throws -> [String: JSONValue] {
    try require(bytes.count <= 1048576, "Index exceeds size limit")
    let root = try object(JSONValue(parsing: bytes))
    let format = try integer(root, "format")
    try require(format == 2 || (!signed && format == 1), "Signing requires format 2")
    try keys(root, format == 2 ? ["format","name","bundles","publicKey","sequence","previousKeys"] : ["format","name","bundles"])
    let name = try string(root,"name").trimmingCharacters(in: .whitespacesAndNewlines)
    try require(!name.isEmpty && name.unicodeScalars.count <= 80, "Invalid repository name")
    if format == 2 {
        _ = try integer(root,"sequence")
        let current = try publicKey(string(root,"publicKey"))
        if let previous = root["previousKeys"] {
            guard case .array(let entries) = previous else { throw Failure(message: "Invalid rotations") }
            try require(entries.count <= 8, "Too many rotations")
            var seen = Set<String>()
            for entry in entries {
                let fields = try object(entry)
                try require(Set(fields.keys) == ["publicKey","replacement","reason","signature"], "Invalid rotation fields")
                let old = try publicKey(string(fields,"publicKey"))
                let replacement = try publicKey(string(fields,"replacement"))
                let reason = try string(fields,"reason")
                try require(replacement == current && seen.insert(old.encoded).inserted, "Invalid rotation keys")
                try require(!reason.isEmpty && reason == reason.trimmingCharacters(in: .whitespacesAndNewlines) && reason.unicodeScalars.count <= 200, "Invalid rotation reason")
                let statement = RepositoryRotationStatement(previousKey: old,replacement: replacement,reason: reason)
                guard let sig = RepositorySignature(encoded: try string(fields,"signature")), old.verifies(sig, over: statement.signedPayload) else { throw Failure(message: "Invalid rotation signature") }
            }
        }
    }
    guard case .array = root["bundles"] else { throw Failure(message: "Missing bundles") }
    return root
}
func verify(_ index: URL) throws {
    let bytes = try Data(contentsOf: index)
    let root = try metadata(bytes, signed: true)
    let key = try publicKey(string(root,"publicKey"))
    guard let sig = RepositorySignature(encoded: try Data(contentsOf: URL(fileURLWithPath:index.path+".sig"))), key.verifies(sig,over: bytes) else { throw Failure(message: "Invalid index signature") }
    try checkDigests(root,index: index)
    print(key.fingerprint)
}
func checkDigests(_ root: [String: JSONValue], index: URL) throws {
    guard case .array(let bundles) = root["bundles"] else { throw Failure(message: "Missing bundles") }
    var ids = Set<String>(); var locals = Set<String>()
    for value in bundles {
        let bundle = try object(value)
        try keys(bundle,["id","version","script","scriptSHA256","sources"])
        let id = try string(bundle,"id"); let version = try integer(bundle,"version")
        try require(id.count <= 64 && id.range(of:"^[a-z0-9.-]+$",options:.regularExpression) != nil && ids.insert(id).inserted,"Invalid bundle id")
        let script = try string(bundle,"script")
        let path: String
        if script.hasPrefix("https://raw.githubusercontent.com/proxy-link/mangacarta-sources/main/") {
            path = String(script.dropFirst("https://raw.githubusercontent.com/proxy-link/mangacarta-sources/main/".count))
        } else { path = script }
        try require(!path.hasPrefix("/") && !path.contains(":") && !path.split(separator:"/").contains(".."),"Script must be local")
        if try integer(root,"format") == 2 {
            try require(path == "bundles/\(id)/\(version)/engine.js", "Format 2 requires immutable bundle URLs")
        }
        let url = index.deletingLastPathComponent().appendingPathComponent(path).resolvingSymlinksInPath()
        let data = try Data(contentsOf:url)
        try require(data.count <= 10485760 && digest(data) == string(bundle,"scriptSHA256"),"Script digest mismatch")
        guard case .array(let sources) = bundle["sources"], !sources.isEmpty else { throw Failure(message:"Empty sources") }
        for value in sources {
            let source = try object(value)
            if case .string(let id) = source["localId"] { try require(locals.insert(id).inserted,"Duplicate local id") }
        }
    }
}
func vector() throws {
    let fixture = URL(fileURLWithPath:#filePath).deletingLastPathComponent().appendingPathComponent("fixtures/rotation-vector.json")
    let fields = try object(JSONValue(parsing:Data(contentsOf:fixture)))
    let hex = try string(fields,"payloadHex")
    var bytes = Data(); var at=hex.startIndex
    while at < hex.endIndex {
        let end=hex.index(at,offsetBy:2); guard let byte=UInt8(hex[at..<end],radix:16) else { throw Failure(message:"Invalid hex") }; bytes.append(byte); at=end
    }
    let old=try publicKey(string(fields,"publicKey")); let new=try publicKey(string(fields,"replacement"))
    let statement=RepositoryRotationStatement(previousKey:old,replacement:new,reason:try string(fields,"reason"))
    try require(statement.signedPayload == bytes,"Vector serialization mismatch")
    guard let sig=RepositorySignature(encoded:try string(fields,"signature")),old.verifies(sig,over:bytes) else { throw Failure(message:"Vector signature mismatch") }
    try require(old.fingerprint == string(fields,"oldFingerprint") && new.fingerprint == string(fields,"newFingerprint"),"Vector fingerprint mismatch")
    print("Vector verified")
}
func run() throws {
    let args=Array(CommandLine.arguments.dropFirst()); guard let command=args.first else { throw Failure(message:"Missing command") }
    var options=[String:String](); var at=1
    while at < args.count {
        try require(at+1 < args.count && args[at].hasPrefix("--") && options[args[at]] == nil,"Invalid options")
        options[args[at]]=args[at+1]; at+=2
    }
    func option(_ key:String) throws -> String { guard let value=options[key] else { throw Failure(message:"Missing option " + key) }; return value }
    let allowed:[String:Set<String>]=["generate-key":["--out"],"sign":["--index","--key-file"],"verify":["--index"],"rotate":["--old-key-file","--replacement","--reason"],"vector":[]]
    try require(allowed[command] == Set(options.keys),"Invalid command or options")
    switch command {
    case "generate-key":
        let destination = try option("--out")
        let url=canonicalPath(destination)
        try require(!insideCheckout(url) && !insideCheckout(URL(fileURLWithPath:destination).standardizedFileURL),"Key destination must be outside every checkout")
        try require(!FileManager.default.fileExists(atPath:url.path),"Key destination already exists")
        let key=Curve25519.Signing.PrivateKey()
        // Create privately, then link exclusively: a concurrent destination must never be overwritten.
        let staging = url.deletingLastPathComponent().appendingPathComponent(".key-" + UUID().uuidString)
        try FileManager.default.createDirectory(at: staging, withIntermediateDirectories: false,
                                                attributes: [.posixPermissions: 0o700])
        defer { try? FileManager.default.removeItem(at: staging) }
        let temporary = staging.appendingPathComponent("key")
        try require(FileManager.default.createFile(atPath:temporary.path,contents:key.rawRepresentation,
                                                  attributes:[.posixPermissions:0o600]),"Cannot create key file")
        try FileManager.default.linkItem(at: temporary, to: url)
        print(encode(key.publicKey.rawRepresentation)); print(digest(key.publicKey.rawRepresentation))
    case "sign":
        let index=URL(fileURLWithPath:try option("--index")); let bytes=try Data(contentsOf:index)
        let root=try metadata(bytes,signed:true); try checkDigests(root,index:index)
        let key=try privateKey(option("--key-file"))
        try require(encode(key.publicKey.rawRepresentation) == string(root,"publicKey"),"Signing key does not match")
        try Data(encode(key.signature(for:bytes)).utf8).write(to:URL(fileURLWithPath:index.path+".sig"),options:.atomic)
        try verify(index)
    case "verify": try verify(URL(fileURLWithPath:option("--index")))
    case "rotate":
        let key=try privateKey(option("--old-key-file")); let old=try publicKey(encode(key.publicKey.rawRepresentation))
        let new=try publicKey(option("--replacement")); let reason=try option("--reason")
        try require(!reason.isEmpty && reason == reason.trimmingCharacters(in:.whitespacesAndNewlines) && reason.unicodeScalars.count <= 200,"Invalid rotation reason")
        let statement=RepositoryRotationStatement(previousKey:old,replacement:new,reason:reason)
        let result=["publicKey":old.encoded,"replacement":new.encoded,"reason":reason,"signature":encode(try key.signature(for:statement.signedPayload))]
        print(String(decoding:try JSONSerialization.data(withJSONObject:result,options:[.sortedKeys,.withoutEscapingSlashes]),as:UTF8.self))
    case "vector": try vector()
    default: throw Failure(message:"Unknown command")
    }
}
do { try run() } catch let error as Failure {
    FileHandle.standardError.write(Data((error.message+"\n").utf8)); exit(1)
} catch {
    FileHandle.standardError.write(Data("Operation failed\n".utf8)); exit(1)
}
