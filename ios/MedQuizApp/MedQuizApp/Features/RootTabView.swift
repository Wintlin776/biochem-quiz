import SwiftUI

struct RootTabView: View {
    @Environment(AppModel.self) private var appModel

    var body: some View {
        @Bindable var model = appModel

        TabView(selection: $model.selectedTab) {
            Tab("题库", systemImage: "books.vertical.fill", value: RootTab.home) {
                HomeTabView()
            }
            Tab("复习", systemImage: "clock.arrow.circlepath", value: RootTab.review) {
                ReviewHubView()
            }
            Tab("词库", systemImage: "character.book.closed.fill", value: RootTab.vocab) {
                VocabTabView()
            }
            Tab("设置", systemImage: "gearshape.fill", value: RootTab.settings) {
                SettingsTabView()
            }
        }
        .tabBarMinimizeBehavior(.never)
        .tabViewBottomAccessory(isEnabled: appModel.showResumeAccessory) {
            ResumePlaybackAccessory()
        }
        .tint(AppTheme.brandTint)
        .fullScreenCover(item: $model.activeResumeLaunch) { payload in
            NavigationStack {
                QuizSessionView(
                    course: payload.course,
                    title: payload.title,
                    questions: payload.questions,
                    initialQuestionID: payload.initialQuestionID,
                    initialRecords: payload.records,
                    onRecordsChanged: {
                        Task { await appModel.refreshSummaries() }
                    }
                )
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button {
                            appModel.activeResumeLaunch = nil
                        } label: {
                            Image(systemName: "chevron.down")
                                .fontWeight(.semibold)
                        }
                        .accessibilityLabel("返回")
                    }
                }
            }
        }
    }
}
