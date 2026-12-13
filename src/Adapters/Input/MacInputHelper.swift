import CoreGraphics
import Foundation

struct Command: Decodable {
    let op: String
    var x: Double?
    var y: Double?
    var text: String?
    var pixels: Int32?
}

let source = CGEventSource(stateID: .hidSystemState)
let enterKey: CGKeyCode = 36

func mouse(_ type: CGEventType, _ point: CGPoint) {
    CGEvent(
        mouseEventSource: source,
        mouseType: type,
        mouseCursorPosition: point,
        mouseButton: .left
    )?.post(tap: .cghidEventTap)
}

func key(_ code: CGKeyCode, _ text: String?) {
    for down in [true, false] {
        let event = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: down)
        if let text {
            let units = Array(text.utf16)
            event?.keyboardSetUnicodeString(stringLength: units.count, unicodeString: units)
        }
        event?.post(tap: .cghidEventTap)
    }
}

while let line = readLine() {
    guard let command = try? JSONDecoder().decode(Command.self, from: Data(line.utf8)) else {
        print("{\"error\":\"bad command\"}")
        continue
    }
    let point = CGPoint(x: command.x ?? 0, y: command.y ?? 0)
    switch command.op {
    case "position":
        let location = CGEvent(source: nil)?.location ?? .zero
        print("{\"x\":\(location.x),\"y\":\(location.y)}")
        continue
    case "move": mouse(.mouseMoved, point)
    case "down": mouse(.leftMouseDown, point)
    case "up": mouse(.leftMouseUp, point)
    case "char": key(0, command.text)
    case "enter": key(enterKey, nil)
    case "wheel":
        CGEvent(
            scrollWheelEvent2Source: source,
            units: .pixel,
            wheelCount: 1,
            wheel1: command.pixels ?? 0,
            wheel2: 0,
            wheel3: 0
        )?.post(tap: .cghidEventTap)
    default:
        print("{\"error\":\"unknown op\"}")
        continue
    }
    print("{}")
}
