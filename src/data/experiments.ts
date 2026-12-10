export interface Experiment {
  no: string;
  href: string;
  title: string;
  note: string;
  completed: boolean;
}

export const experiments: Experiment[] = [
  {
    completed: true,
    no: "01",
    href: "/demo/workspace/",
    title: "个人工作台",
    note: "仪表板 · 新闻示例 · 任务与打卡（演示数据）",
  },
  {
    completed: true,
    no: "02",
    href: "/demo/crawler/",
    title: "拾取 Harvester",
    note: "粘贴一个网址，看任务从扫描走到归档（模拟）",
  },
  {
    completed: true,
    no: "03",
    href: "/demo/shanhai/",
    title: "山海司 · 巡荒录",
    note: "可直接开局的卡牌 demo",
  },
  {
    completed: true,
    no: "04",
    href: "/demo/cardshop/",
    title: "卡牌店模拟经营",
    note: "开一间店，从进货开始（浏览器版）",
  },
];
