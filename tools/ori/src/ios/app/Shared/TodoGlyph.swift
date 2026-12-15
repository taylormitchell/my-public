import SwiftUI

/// The display states of a todo (TDO-02). `ori-view` decides which one an item shows and what it is called; Swift only names the cases it draws.
enum TodoState: String, Codable {
    case ready, backlog, active, review, blocked, scheduled, done, closed

    var isFinished: Bool { self == .done || self == .closed }
}

enum AgentState: String, Codable {
    case working, watching, permission, question, failed
}

/// A link provider's mark, drawn in place of its agent state's shape (docs/PLUGINS.md).
enum LinkMark: String, Codable {
    case merge, queue, review
}

/// A checkbox whose shape, not color, shows the todo's state, as the web client's does (PRE-01, PRE-02). An agent state that outranks the todo's own takes the inside of the box, drawn as its provider's mark when it gives one.
struct TodoGlyph: View {
    let state: TodoState
    var agent: AgentState? = nil
    var mark: LinkMark? = nil
    var size: CGFloat = 22

    var body: some View {
        Canvas { context, canvas in
            let k = canvas.width / 20
            let ink = GraphicsContext.Shading.foreground
            let line = StrokeStyle(lineWidth: 1.6 * k, lineCap: .round, lineJoin: .round)
            let box = Path(roundedRect: CGRect(x: 1.8 * k, y: 1.8 * k, width: 16.4 * k, height: 16.4 * k), cornerRadius: 4.5 * k)
            let shown = agent == nil ? state : nil
            let filled = shown == .done || shown == .closed
            if filled { context.fill(box, with: ink) }
            context.stroke(box, with: ink, style: shown == .backlog ? StrokeStyle(lineWidth: 1.6 * k, lineCap: .round, dash: [3 * k, 2.4 * k]) : line)

            func stroke(_ path: Path, _ width: CGFloat = 1.6, knockout: Bool = false) {
                context.stroke(path, with: knockout ? .color(.white) : ink, style: StrokeStyle(lineWidth: width * k, lineCap: .round, lineJoin: .round))
            }
            func segments(_ points: [(CGFloat, CGFloat)]) -> Path {
                var p = Path()
                p.move(to: CGPoint(x: points[0].0 * k, y: points[0].1 * k))
                for q in points.dropFirst() { p.addLine(to: CGPoint(x: q.0 * k, y: q.1 * k)) }
                return p
            }
            switch shown {
            case .done: context.stroke(segments([(5.6, 10.4), (8.6, 13.4), (14.4, 6.8)]), with: .color(.white), style: StrokeStyle(lineWidth: 2 * k, lineCap: .round, lineJoin: .round))
            case .closed:
                context.stroke(segments([(6.5, 6.5), (13.5, 13.5)]), with: .color(.white), style: StrokeStyle(lineWidth: 1.8 * k, lineCap: .round))
                context.stroke(segments([(13.5, 6.5), (6.5, 13.5)]), with: .color(.white), style: StrokeStyle(lineWidth: 1.8 * k, lineCap: .round))
            case .active:
                var half = Path()
                half.addRoundedRect(in: CGRect(x: 10 * k, y: 2.6 * k, width: 7.2 * k, height: 14.8 * k), cornerSize: CGSize(width: 3.6 * k, height: 3.6 * k))
                context.fill(half, with: ink)
            case .blocked: stroke(segments([(5.5, 5.5), (14.5, 14.5)]))
            case .scheduled:
                stroke(Path(ellipseIn: CGRect(x: 5.4 * k, y: 5.4 * k, width: 9.2 * k, height: 9.2 * k)), 1.3)
                stroke(segments([(10, 7.6), (10, 10.2), (11.7, 11.2)]), 1.3)
            case .review: context.fill(Path(ellipseIn: CGRect(x: 6.8 * k, y: 6.8 * k, width: 6.4 * k, height: 6.4 * k)), with: ink)
            default: break
            }
            if agent != nil, let mark {
                switch mark {
                case .merge:
                    var m = Path()
                    m.move(to: CGPoint(x: 6.6 * k, y: 14.4 * k))
                    m.addLine(to: CGPoint(x: 6.6 * k, y: 12.8 * k))
                    m.addQuadCurve(to: CGPoint(x: 10 * k, y: 9.4 * k), control: CGPoint(x: 6.6 * k, y: 9.4 * k))
                    m.addQuadCurve(to: CGPoint(x: 13.4 * k, y: 12.8 * k), control: CGPoint(x: 13.4 * k, y: 9.4 * k))
                    m.addLine(to: CGPoint(x: 13.4 * k, y: 14.4 * k))
                    stroke(m); stroke(segments([(10, 9.4), (10, 5.4)])); stroke(segments([(8.1, 7.2), (10, 5.3), (11.9, 7.2)]))
                case .queue: for y in [6.8, 10, 13.2] as [CGFloat] { stroke(segments([(6, y), (14, y)])) }
                case .review:
                    var eye = Path()
                    eye.move(to: CGPoint(x: 4.9 * k, y: 10 * k))
                    eye.addQuadCurve(to: CGPoint(x: 15.1 * k, y: 10 * k), control: CGPoint(x: 10 * k, y: 3.6 * k))
                    eye.addQuadCurve(to: CGPoint(x: 4.9 * k, y: 10 * k), control: CGPoint(x: 10 * k, y: 16.4 * k))
                    eye.closeSubpath()
                    stroke(eye); stroke(Path(ellipseIn: CGRect(x: 9.2 * k, y: 9.2 * k, width: 1.6 * k, height: 1.6 * k)))
                }
                return
            }
            switch agent {
            case .working, .watching:
                var arc = Path()
                arc.addArc(center: CGPoint(x: 10 * k, y: 10 * k), radius: 4.4 * k, startAngle: .degrees(-90), endAngle: .degrees(160), clockwise: false)
                stroke(arc, 1.8)
            case .permission: stroke(segments([(10, 5.6), (10, 10.8)]), 2.2); stroke(segments([(10, 14.2), (10, 14.3)]), 2.2)
            case .question:
                var q = Path()
                q.addArc(center: CGPoint(x: 9.2 * k, y: 7.6 * k), radius: 2.2 * k, startAngle: .degrees(180), endAngle: .degrees(60), clockwise: false)
                q.addLine(to: CGPoint(x: 10 * k, y: 10.9 * k))
                stroke(q, 1.8); stroke(segments([(10, 14.2), (10, 14.3)]), 1.8)
            case .failed: stroke(segments([(7, 7), (13, 13)]), 1.8); stroke(segments([(13, 7), (7, 13)]), 1.8)
            case nil: break
            }
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}
