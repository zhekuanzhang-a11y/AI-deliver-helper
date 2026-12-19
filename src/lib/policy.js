// 策略配置：澄清上限、默认值、打分权重、列表规模与多样性
export const POLICY = {
  clarification: {
    maxQuestions: 2,
    defaultBudget: 30,
    order: ['avoid', 'budget'],
  },
  ranking: {
    weights: {
      cuisine: 30,
      oilBase: 8,
      budgetMax: 12,
      budgetDefault: 6,
      staple: 10,
      weekendOil: 6,
      favorite: 12,
      // 店铺评分加分：round((rating - 4.0) × 10)，如 4.7 分 = +7
      shopRatingBase: 10,
      // 低卡偏好：≤500 千卡 +40；501-600 千卡 +15
      lowCal: 40,
      lowCalNear: 15,
      randomMax: 12,
    },
    weekendOilThreshold: 2,
    listSize: 3,
    // 送给模型打推荐值的候选数量（支持按推荐值排名连续翻 4 组）
    modelCandidateWindow: 12,
    // 模型不可用时的本地推荐值兜底：98 起每靠后一名 -4，最低 60
    fallbackValueBase: 98,
    fallbackValueStep: 4,
    fallbackValueMin: 60,
  },
  memory: {
    cuisinePrefThreshold: 3,
  },
};
