import Foundation

func commandRank(query: String, title: String) -> Int? {
    let query = query.lowercased()
    let title = title.lowercased()
    if query.isEmpty || title.hasPrefix(query) { return 0 }
    if (" " + title).contains(" " + query) { return 1 }
    var rest = title[...]
    for character in query {
        guard let found = rest.firstIndex(of: character) else { return nil }
        rest = rest[rest.index(after: found)...]
    }
    return 2
}

public func rankCommands(query: String, titles: [[String]]) -> [Int] {
    let ranked = titles.enumerated().compactMap { index, names in
        names.compactMap { commandRank(query: query, title: $0) }.min().map { (rank: $0, index: index) }
    }
    return ranked.sorted { ($0.rank, $0.index) < ($1.rank, $1.index) }.map(\.index)
}
