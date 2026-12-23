/* Course metadata used by the shared quiz page. Keep IDs stable for saved progress. */
window.QuizCourses = {
  biochem: {
    filters: { mcq: "选择题", A1: "A1", A2: "A2", B1: "B1", term: "名词解释", short: "简答题" },
    name: "生化与分子生物学",
    page: "biochem.html",
    syncEndpoint: "/api/sync",
    globalKey: "BIOCHEM_DATA",
    bilingual: true,
    richEnglish: true,
    parts: ["第一篇 生物分子结构与功能", "第二篇 代谢及其调节", "第三篇 分子生物学", "第四篇 医学专题"],
    summary: ({ totalChapters, totalQuestions, counts }) =>
      `共 ${totalChapters} 章、${totalQuestions} 道习题（名词解释 ${counts.term} · 选择题 ${counts.mcq} · 简答题 ${counts.short}），支持中英双语切换、全题精析与云端同步。`,
    imageCaptions: {
      fig15_1: "图15-1 细胞类型（点击放大）",
      fig17_2: "图17-2 实验结果（点击放大）",
    },
  },
  histology: {
    filters: { mcq: "选择题", A1: "A1", A2: "A2", B1: "B1", X: "X 多选", essay: "论述题", term: "名词解释", short: "简答题" },
    name: "组织学与胚胎学",
    globalKey: "HISTOLOGY_DATA",
    bilingual: true,
    showSourcePage: true,
    parts: ["组织学 · 第 1–19 章", "胚胎学 · 第 20–28 章"],
    summary: ({ totalChapters, totalQuestions, counts }) =>
      `共 ${totalChapters} 章、${totalQuestions} 道习题（名词解释 ${counts.term} · 选择题 ${counts.mcq} · 简答题 ${counts.short} · 论述题 ${counts.essay}）`,
    multiSelectLabel: "X 多选题",
    plainMcqExplanations: true,
  },
  immunology: {
    filters: { mcq: "选择题", A1: "单选", X: "多选", blank: "填空题", judge: "判断改错", term: "名词解释", short: "简答题", essay: "论述题" },
    name: "医学免疫学",
    globalKey: "IMMUNOLOGY_DATA",
    parts: ["章节习题 · 第 1–20 章", "模拟试题 · Ⅰ–Ⅲ 套"],
    summary: ({ totalQuestions, counts }) =>
      `共 20 章 + 3 套模拟试题（${totalQuestions} 题：单选 ${counts.a1} · 多选 ${counts.x} · 填空 ${counts.blank} · 判断改错 ${counts.judge} · 名解 ${counts.term} · 简答 ${counts.short} · 论述 ${counts.essay}）`,
    multiSelectLabel: "多项选择题",
    singleSelectLabel: "单项选择题",
    resumeTypeLabels: { A1: "单选", X: "多选" },
    missingAnswerBadge: true,
    chapterBadge: n => n <= 20 ? `第 ${n} 章` : `模拟试题 ${["Ⅰ", "Ⅱ", "Ⅲ"][n - 21] || n - 20}`,
    mockExamPart: 2,
  },
  mayuan: {
    filters: { A1: "单选", X: "多选" },
    name: "马克思主义基本原理",
    globalKey: "MAYUAN_DATA",
    parts: ["教材章节 · 导论–第 7 章", "附录 · 2025 考研真题"],
    summary: ({ totalQuestions, counts }) =>
      `共 8 章 + 2025 考研真题（${totalQuestions} 题：单选 ${counts.a1} · 多选 ${counts.x}）`,
    multiSelectLabel: "多项选择题",
    singleSelectLabel: "单项选择题",
    resumeTypeLabels: { A1: "单选", X: "多选" },
    chapterBadge: n => n === 1 ? "导论" : n <= 8 ? `第 ${n - 1} 章` : "2025 真题",
    chapterShortTitle: c => c.chapter === 1
      ? "导论"
      : c.chapter <= 8
        ? c.title.replace(/^第([一二三四五六七八九十]+)章\s*/, `${c.chapter - 1}. `)
        : "2025 考研真题",
  },
  anatomy: {
    filters: { mcq: "选择题", A1: "单选", X: "多选", 判断题: "判断题", blank: "填空题", short: "简答题" },
    name: "人体解剖学",
    globalKey: "ANATOMY_DATA",
    bilingual: true,
    defaultLanguage: "en",
    dataVersion: "bilingual",
    parts: ["Unit 1 · 绪论与骨关节", "Unit 2 · 下肢", "Unit 3 · 上肢与乳腺", "Unit 4 · 胸部", "Unit 5 · 腹部", "Unit 6 · 盆部与会阴", "综合 · 病例与跨区整合"],
    summary: ({ totalChapters, totalQuestions, counts }) =>
      `共 ${totalChapters} 章、${totalQuestions} 道中英双语习题（单选 ${counts.a1} · 多选 ${counts.x} · 判断 ${counts.judge} · 填空 ${counts.blank} · 简答 ${counts.short}）`,
    multiSelectLabel: "多项选择题",
    singleSelectLabel: "单项选择题",
    resumeTypeLabels: { A1: "单选", X: "多选", 判断题: "判断题" },
    chapterShortTitle: c => `${c.chapter}. ${c.title}`,
  },
};
