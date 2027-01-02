import AppKit

@main
@MainActor
final class MedQuizApp: NSObject, NSApplicationDelegate {
    private var mainWindow: StudyWindow?

    static func main() {
        let app = NSApplication.shared
        let delegate = MedQuizApp()
        app.delegate = delegate
        app.setActivationPolicy(.regular)
        withExtendedLifetime(delegate) { app.run() }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        let model = AppModel()
        model.appearanceMode.apply()
        model.loadInitialContent()
        let controller = StudyWindow(model: model)
        mainWindow = controller
        makeMenus(controller)
        controller.showWindow(nil)
        NSApp.activate()
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        mainWindow?.showWindow(nil)
        return true
    }

    private func makeMenus(_ controller: StudyWindow) {
        let bar = NSMenu()

        func section(_ title: String) -> NSMenu {
            let menu = NSMenu(title: title)
            let item = NSMenuItem()
            item.submenu = menu
            bar.addItem(item)
            return menu
        }

        let app = section("MedQuiz")
        app.addItem(withTitle: "关于 MedQuiz", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        app.addItem(withTitle: "设置…", action: #selector(StudyWindow.settings), keyEquivalent: ",").target = controller
        app.addItem(.separator())
        app.addItem(withTitle: "隐藏 MedQuiz", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        app.addItem(withTitle: "隐藏其他", action: #selector(NSApplication.hideOtherApplications(_:)), keyEquivalent: "h").keyEquivalentModifierMask = [.command, .option]
        app.addItem(withTitle: "全部显示", action: #selector(NSApplication.unhideAllApplications(_:)), keyEquivalent: "")
        app.addItem(.separator())
        app.addItem(withTitle: "退出 MedQuiz", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")

        let edit = section("编辑")
        for (label, action, key) in [
            ("撤销", "undo:", "z"),
            ("重做", "redo:", "Z"),
            ("剪切", "cut:", "x"),
            ("复制", "copy:", "c"),
            ("粘贴", "paste:", "v"),
            ("全选", "selectAll:", "a")
        ] {
            edit.addItem(withTitle: label, action: NSSelectorFromString(action), keyEquivalent: key)
        }

        let study = section("学习")
        let studyItems: [(String, Selector, String, NSEvent.ModifierFlags)] = [
            ("题库总览", #selector(StudyWindow.home), "1", [.command]),
            ("复习中心", #selector(StudyWindow.review), "2", [.command]),
            ("学习统计", #selector(StudyWindow.analytics), "3", [.command]),
            ("纠错讨论", #selector(StudyWindow.forum), "4", [.command]),
            ("医学词库", #selector(StudyWindow.vocabulary), "5", [.command]),
        ]
        for (label, action, key, mods) in studyItems {
            let item = study.addItem(withTitle: label, action: action, keyEquivalent: key)
            item.keyEquivalentModifierMask = mods
            item.target = controller
        }
        study.addItem(.separator())
        for (label, action, key, mods) in [
            ("继续刷题", #selector(StudyWindow.resume), "r", [.command, .shift]),
            ("全局搜索", #selector(StudyWindow.search), "k", [.command]),
            ("查找题目", #selector(StudyWindow.search), "f", [.command]),
            ("同步学习进度", #selector(StudyWindow.sync), "r", [.command]),
            ("返回上一页", #selector(StudyWindow.back), "[", [.command])
        ] as [(String, Selector, String, NSEvent.ModifierFlags)] {
            let item = study.addItem(withTitle: label, action: action, keyEquivalent: key)
            item.keyEquivalentModifierMask = mods
            item.target = controller
        }

        let view = section("视图")
        for (label, action, key, mods) in [
            ("切换左侧导航栏", #selector(StudyWindow.toggleSource), "s", [.command, .control]),
            ("切换右侧检查器", #selector(StudyWindow.toggleInspector), "i", [.command, .option]),
            ("筛选与排版", #selector(StudyWindow.toggleFilterInspector), "l", [.command]),
            ("AI 助教", #selector(StudyWindow.toggleTutorInspector), "j", [.command])
        ] as [(String, Selector, String, NSEvent.ModifierFlags)] {
            let item = view.addItem(withTitle: label, action: action, keyEquivalent: key)
            item.keyEquivalentModifierMask = mods
            item.target = controller
        }
        view.addItem(.separator())
        view.addItem(withTitle: "进入全屏幕", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f").keyEquivalentModifierMask = [.command, .control]

        let window = section("窗口")
        window.addItem(withTitle: "最小化", action: #selector(NSWindow.miniaturize(_:)), keyEquivalent: "m")
        window.addItem(withTitle: "缩放", action: #selector(NSWindow.zoom(_:)), keyEquivalent: "")
        window.addItem(withTitle: "关闭窗口", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        NSApp.windowsMenu = window
        NSApp.mainMenu = bar
    }
}
