/**
 * 学科词表（运行时）：与 catalog/subject-tag-map.json 的 54 条标签一一对齐。
 *
 * 为什么静态写一份而不是运行时读 tag-map：那是**构建期**脚本的输入，
 * 不在 public/ 下，浏览器拿不到；而意图分类是每次按键都可能跑的路径，
 * 不能为 54 条词多打一次网络请求。两边内容由 tools/verify-subjects.mjs
 * 的标签白名单约束，改标签表时记得同步这里。
 *
 * 别名的取法：用户真会打出来的口语，不是标准标签名的同义词。
 * 「代码 / 学代码 / 写代码」没人会打「编程」；「人工智能」也少有人打「机器学习」。
 *
 * 标签名还有一个不显眼的作用：它是**分片内的检索键**。
 * 学科检索拿标签名去搜分片里的书名/作者，所以标签名得落在书名里才搜得到——
 * 「投资理财」「哲学入门」「古典文学」「中国史」这类名字豆瓣上有，
 * 但带这些标签的书书名里几乎不出现（0-2 本命中），搜过去是空的。
 * 词表里的名字因此选「投资」「哲学」「文学」「历史」这类书名里真有的词，
 * 用户口语由别名接住（「想学投资理财入门」照样命中「投资」）。
 *
 * 顺序有意义：同一大类只留**最长命中**的标签，长度相同时先出现者胜出，
 * 所以「机器学习」必须排在「人工智能」前面（否则「想了解人工智能」会被 AI 标签抢走）。
 */

export interface SubjectTag {
  /** 标准标签（与分片 subject_tags 字段一致） */
  tag: string;
  /** 中图法大类码，对应 public/catalog/subjects/<clc>.json */
  clc: string;
  clcLabel: string;
  /** 用户真会打出来的简称 / 大小写变体 */
  aliases: string[];
}

export const SUBJECT_TAGS: readonly SubjectTag[] = [
  { tag: '高等数学', clc: 'O', clcLabel: '数学', aliases: ['高数', '高等数学2', '高数2', '微积分'] },
  { tag: '线性代数', clc: 'O', clcLabel: '数学', aliases: ['线代', '线性代数'] },
  { tag: '概率论', clc: 'O', clcLabel: '数学', aliases: ['概率', '概率论'] },
  { tag: '数理统计', clc: 'O', clcLabel: '数学', aliases: ['统计', '概统', '数理统计'] },
  { tag: '离散数学', clc: 'O', clcLabel: '数学', aliases: ['离散数学'] },
  { tag: '数学分析', clc: 'O', clcLabel: '数学', aliases: ['数分', '数学分析'] },
  { tag: 'Python', clc: 'TP', clcLabel: '计算机科学', aliases: ['python', 'py', 'python编程', 'python入门'] },
  { tag: '编程', clc: 'TP', clcLabel: '计算机科学', aliases: ['编程', '代码', '学代码', '写代码', '程序设计', '软件开发', '计算机程序'] },
  { tag: '算法', clc: 'TP', clcLabel: '计算机科学', aliases: ['算法', 'leetcode', '算法入门', '数据结构与算法'] },
  { tag: '数据结构', clc: 'TP', clcLabel: '计算机科学', aliases: ['数据结构', '数据结构入门'] },
  { tag: '计算机', clc: 'TP', clcLabel: '计算机科学', aliases: ['计算机', 'cs', '计算机科学'] },
  { tag: '机器学习', clc: 'TP', clcLabel: '计算机科学', aliases: ['机器学习', 'ai', '人工智能', '深度学习', '神经网络'] },
  { tag: '前端', clc: 'TP', clcLabel: '计算机科学', aliases: ['前端', '前端开发', '网页开发', 'web开发'] },
  { tag: '人工智能', clc: 'TP', clcLabel: '计算机科学', aliases: ['人工智能', 'ai入门'] },
  { tag: 'Java', clc: 'TP', clcLabel: '计算机科学', aliases: ['java', 'java编程', 'j2ee'] },
  { tag: 'C语言', clc: 'TP', clcLabel: '计算机科学', aliases: ['c语言', 'c程序设计', 'c++', 'cpp'] },
  { tag: '英语', clc: 'H', clcLabel: '语言', aliases: ['英语', '英文', '英语入门', '英美'] },
  { tag: '日语', clc: 'H', clcLabel: '语言', aliases: ['日语', '日语学习', '日语入门', '五十音'] },
  { tag: '英语学习', clc: 'H', clcLabel: '语言', aliases: ['英语学习', '英语自学', '英语教材'] },
  { tag: '英语口语', clc: 'H', clcLabel: '语言', aliases: ['英语口语', '口语', '英语口语入门'] },
  { tag: '考研', clc: 'G', clcLabel: '教育考试', aliases: ['考研', '研究生考试', '考研究生'] },
  { tag: '物理', clc: 'O4', clcLabel: '物理学', aliases: ['物理', '物理学', '物理入门'] },
  { tag: '化学', clc: 'O6', clcLabel: '化学', aliases: ['化学', '化学入门'] },
  { tag: '经济学', clc: 'F', clcLabel: '经济', aliases: ['经济学', '经济', '经济入门'] },
  { tag: '会计', clc: 'F', clcLabel: '经济', aliases: ['会计', '考会计', '会计入门'] },
  { tag: '投资', clc: 'F', clcLabel: '经济', aliases: ['投资理财', '理财', '投资', '炒股', '基金', '理财入门', '投资入门'] },
  { tag: '股票', clc: 'F', clcLabel: '经济', aliases: ['股票', '股票入门', '看盘'] },
  { tag: '营销', clc: 'F', clcLabel: '经济', aliases: ['营销', '市场营销', '营销入门', '销售'] },
  { tag: '法律', clc: 'D', clcLabel: '法律', aliases: ['法律', '法学', '法律入门'] },
  { tag: '医学', clc: 'R', clcLabel: '医学', aliases: ['医学', '医学入门', '医学生'] },
  { tag: '绘画', clc: 'J', clcLabel: '艺术', aliases: ['绘画', '画画', '绘画入门', '学绘画', '国画', '中国画'] },
  { tag: '美术', clc: 'J', clcLabel: '艺术', aliases: ['美术', '美术入门', '学美术', '艺术', '美术史'] },
  { tag: '素描', clc: 'J', clcLabel: '艺术', aliases: ['素描', '素描入门', '速写'] },
  { tag: '水彩', clc: 'J', clcLabel: '艺术', aliases: ['水彩', '水彩入门', '水彩画'] },
  { tag: '油画', clc: 'J', clcLabel: '艺术', aliases: ['油画', '油画入门'] },
  { tag: '摄影', clc: 'J', clcLabel: '艺术', aliases: ['摄影', '摄影入门', '数码相机', '拍照片', '拍照', '单反'] },
  { tag: '设计', clc: 'J', clcLabel: '艺术', aliases: ['设计', '设计入门', '平面设计', 'ui设计', '交互设计', '视觉设计'] },
  { tag: '音乐', clc: 'J', clcLabel: '艺术', aliases: ['音乐', '音乐入门', '乐理', '音乐史', '乐器'] },
  { tag: '书法', clc: 'J', clcLabel: '艺术', aliases: ['书法', '书法入门', '练字', '毛笔字', '硬笔书法'] },
  { tag: '电影', clc: 'J', clcLabel: '艺术', aliases: ['影视', '电影', '电视剧', '影视鉴赏', '看剧'] },
  { tag: '吉他', clc: 'J', clcLabel: '艺术', aliases: ['吉他', '吉他入门', '学吉他', '弹吉他'] },
  { tag: '文学史', clc: 'I', clcLabel: '文学', aliases: ['文学史', '文学鉴赏', '文学入门', '文学理论'] },
  { tag: '文学', clc: 'I', clcLabel: '文学', aliases: ['文学', '古典文学', '经典文学', '文学入门'] },
  { tag: '写作', clc: 'I', clcLabel: '文学', aliases: ['写作', '写作入门', '文案', '怎么写', '怎么表达', '表达技巧', '写作技巧'] },
  { tag: '诗歌', clc: 'I', clcLabel: '文学', aliases: ['诗歌', '诗词', '诗歌入门', '古诗'] },
  { tag: '哲学', clc: 'B', clcLabel: '哲宗', aliases: ['哲学入门', '哲学', '思辨', '哲学思辨', '哲学导论'] },
  { tag: '宗教', clc: 'B', clcLabel: '哲宗', aliases: ['宗教', '信仰', '宗教文化', '佛学'] },
  { tag: '美学', clc: 'B', clcLabel: '哲宗', aliases: ['美学', '审美', '美学入门'] },
  { tag: '机械', clc: 'T', clcLabel: '工业技术', aliases: ['机械', '机械入门', '机械工程', '机械制造', '机床'] },
  { tag: '工程', clc: 'T', clcLabel: '工业技术', aliases: ['工程', '工程入门', '工程技术', '土木工程'] },
  { tag: '建筑', clc: 'T', clcLabel: '工业技术', aliases: ['建筑', '建筑入门', '建筑设计', '土木'] },
  { tag: '汽车', clc: 'T', clcLabel: '工业技术', aliases: ['汽车', '开车', '学车', '驾驶', '驾照', '驾考'] },
  { tag: '历史', clc: 'K', clcLabel: '历史地理', aliases: ['历史', '历史学', '历史入门', '史学', '世界史', '中国史', '中国历史', '全球史'] },
  { tag: '考古', clc: 'K', clcLabel: '历史地理', aliases: ['考古', '考古入门', '文物', '历史考古'] },
];

/** 长词优先：先匹配「高等数学」再匹配「数学」，避免短词截胡 */
export function matchSubjectTags(text: string): SubjectTag[] {
  const lower = text.toLowerCase();
  const hit: SubjectTag[] = [];
  for (const t of SUBJECT_TAGS) {
    const words = [t.tag, ...t.aliases].sort((a, b) => b.length - a.length);
    if (words.some((w) => lower.includes(w.toLowerCase()))) hit.push(t);
  }
  // 同一大类的多个标签只留最长命中的那个
  const byClc = new Map<string, SubjectTag>();
  for (const t of hit) {
    const prev = byClc.get(t.clc);
    if (prev === undefined || t.tag.length > prev.tag.length) byClc.set(t.clc, t);
  }
  return [...byClc.values()];
}
