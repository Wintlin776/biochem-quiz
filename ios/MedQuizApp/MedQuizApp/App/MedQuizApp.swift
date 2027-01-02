import SwiftUI

@main
struct MedQuizApp: App {
    @State private var appModel = AppModel()

    var body: some Scene {
        WindowGroup {
            RootTabView()
                .environment(appModel)
                .task {
                    appModel.loadInitialContent()
                }
        }
    }
}
