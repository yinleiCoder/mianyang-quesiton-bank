-- 0171: 试卷蓝图（只读细目表）
--
-- 给试卷详情页与审批详情页提供「题型 × 知识点 × 难度 × 分值」的覆盖矩阵。
-- 只读：不写库、不改卷面、不返回题目 content/答案。
--
-- 口径：
--   · 标签取题目在卷内**钉住的那一版**（paper_items.question_version_id 对应的
--     version_tags），不是当前入库版——蓝图描述的是这份卷子本身。
--   · 同一道题挂多个标签时，由前端聚合时按标签各计一次。
--   · 不返回 content/answer（0116 的答案泄露教训）：只返回题项元数据与标签。
--
-- 权限：can_read_paper_version（作者/教师/管理员/本版审批人/已发布卷的登录用户）。
-- 学生即使能调用，也拿不到答案；页面层只在教师类角色渲染卡片。

create or replace function public.paper_blueprint(p_version_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_ver public.paper_versions%rowtype;
  v_items jsonb;
begin
  if not public.can_read_paper_version(p_version_id) then
    raise exception '无权查看这份试卷' using errcode = '42501';
  end if;

  select * into v_ver from public.paper_versions where id = p_version_id;
  if not found then
    return null;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'item_id', i.id,
           'seq', i.seq,
           'section_id', i.section_id,
           'section_title', s.title,
           'qtype', i.qtype,
           'difficulty', i.difficulty,
           'score', i.score,
           'tag_ids', coalesce(t.tag_ids, '[]'::jsonb),
           'tag_names', coalesce(t.tag_names, '[]'::jsonb)
         ) order by i.seq), '[]'::jsonb)
    into v_items
    from public.paper_items i
    join public.paper_sections s on s.id = i.section_id
    left join lateral (
      select jsonb_agg(vt.tag_id) as tag_ids,
             jsonb_agg(vt.tag_name) as tag_names
      from public.version_tags vt
      where vt.version_id = i.question_version_id
    ) t on true
    where i.paper_version_id = p_version_id;

  return jsonb_build_object(
    'version_id', v_ver.id,
    'title', v_ver.title,
    'total_score', v_ver.total_score,
    'target_score', v_ver.target_score,
    'item_count', coalesce(jsonb_array_length(v_items), 0),
    'items', v_items);
end;
$$;

revoke execute on function public.paper_blueprint(uuid) from public, anon;
grant execute on function public.paper_blueprint(uuid) to authenticated;

comment on function public.paper_blueprint(uuid) is
  '试卷蓝图（只读）：题项题型/难度/分值 + 钉住版本的标签；不返回 content/答案';

notify pgrst, 'reload schema';
