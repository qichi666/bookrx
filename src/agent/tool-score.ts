/**
 * 能力卡 · 打分（score）
 *
 * 三个工具串成主链路：诊断 → 打分 → 解释。三者的分工必须清楚：
 * - `diagnose`：把用户的选择变成诊断记录，**不产生任何推荐**
 * - `score_books`：唯一的判断工具，七因子内核一行没改
 * - `explain_choice`：只把打分结果翻成人话，**取不到的字段就不写**
 *
 * 第三点最容易走偏。让解释工具自己去"补一句合理的理由"，
 * 就等于让语言层偷偷做判断；这条一旦开口，护栏叙事当场破产。
 */

import { buildDiagnosis } from '@/engine/diagnose.js';
import { computeResult } from '@/engine/result.js';
import { tierOf } from '@/domain/scoring/tier.js';
import { ok, fail } from './envelope.js';
import { asAnswers, asDiagnosis, isRecord } from './guards.js';
import type { AgentBook, AgentClaim, Envelope, Evidence } from './contracts.js';
import type { ToolContext } from './types.js';

export function diagnose(args: Record<string, unknown>, ctx: ToolContext): Envelope {
  const answers = asAnswers(args['answers']);
  if (answers === null) {
    return fail(
      'arg_error',
      'diagnose 需要完整的 answers（domain / tags / primary）',
      '先补 domain 与至少一个标签；缺哪一项就问哪一项，别用默认值硬凑',
      'diagnose',
      ctx.handle,
    );
  }
  const { diagnosis, userTags } = buildDiagnosis(answers);
  const evidence: Evidence[] = diagnosis.need_tags.map((n) => ({
    field: `need_tag.${n.tag}`,
    value: Number(n.weight.toFixed(4)),
  }));
  return ok(
    { diagnosis, userTags, tag_count: diagnosis.need_tags.length },
    { equiv_class: 'diagnose', handle: ctx.handle, evidence, confidence: 1 },
  );
}

export function scoreBooks(args: Record<string, unknown>, ctx: ToolContext): Envelope {
  const diagnosis = asDiagnosis(args['diagnosis']);
  if (diagnosis === null) {
    return fail(
      'arg_error',
      'score_books 需要 diagnose 产出的 diagnosis',
      '按 depends_on 取上一步的 data.diagnosis，不要在这里自己拼一个',
      'score',
      ctx.handle,
    );
  }
  const r = computeResult(diagnosis);
  const books: AgentBook[] = r.items.map((it) => {
    const tier = tierOf(it.score_bp, it.primary_hit, it.book_coverage_bp);
    return {
      book_id: it.book.book_id,
      title: it.book.title,
      author: it.book.author_display.join(' / '),
      score_bp: it.score_bp,
      primary_hit: it.primary_hit,
      tier: tier.tier,
      est_reading_hours: typeof it.book.est_reading_hours === 'number' ? it.book.est_reading_hours : null,
    };
  });
  const evidence: Evidence[] = books.map((b) => ({ book_id: b.book_id, field: 'score_bp', value: b.score_bp }));
  return ok(
    { books, dropped: r.filtered.length, topped_up_by_external: r.toppedUp },
    { equiv_class: 'score', handle: ctx.handle, evidence, confidence: 1 },
  );
}

export function explainChoice(args: Record<string, unknown>, ctx: ToolContext): Envelope {
  const raw = args['books'];
  if (!Array.isArray(raw)) {
    return fail(
      'arg_error',
      'explain_choice 需要 score_books 产出的 books',
      '按 depends_on 取上一步的 data.books；不要在这里重新排序或改分数',
      'explain',
      ctx.handle,
    );
  }
  const books = raw.filter(isRecord) as unknown as AgentBook[];
  const claims: AgentClaim[] = [];
  for (const b of books) {
    claims.push({
      claim_id: `${b.book_id}:rank`,
      book_id: b.book_id,
      field: 'score_bp',
      value: b.score_bp,
      text: `《${b.title}》综合分 ${(b.score_bp / 100).toFixed(1)}`,
    });
    claims.push({
      claim_id: `${b.book_id}:primary`,
      book_id: b.book_id,
      field: 'primary_hit',
      value: b.primary_hit,
      text: b.primary_hit > 0 ? '命中你这次说的主诉' : '没命中主诉，只能算拓宽视野',
    });
    claims.push({
      claim_id: `${b.book_id}:tier`,
      book_id: b.book_id,
      field: 'tier',
      value: b.tier,
      text: b.tier === 'strong' ? '匹配度高' : b.tier === 'worth' ? '值得一试' : '先试着看看',
    });
    if (b.est_reading_hours !== null) {
      claims.push({
        claim_id: `${b.book_id}:hours`,
        book_id: b.book_id,
        field: 'est_reading_hours',
        value: b.est_reading_hours,
        text: `预计 ${b.est_reading_hours} 小时`,
      });
    }
  }
  const evidence: Evidence[] = claims.map((c) => ({ book_id: c.book_id, field: c.field, value: c.value }));
  return ok({ claims }, { equiv_class: 'explain', handle: ctx.handle, evidence, confidence: 1 });
}
