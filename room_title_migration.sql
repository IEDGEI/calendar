-- 방 제목 수정. Supabase SQL Editor에서 프런트엔드 배포 전에 한 번 실행하세요.
-- date_range_migration.sql의 기존 4개 인자 함수를 유지하므로 이전 화면도 동작합니다.
begin;

create or replace function public.set_calendar_settings(
  p_room_code text,
  p_finalized_date date,
  p_schedule_start_date date,
  p_schedule_end_date date,
  p_room_name text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text := upper(trim(p_room_code));
  v_name text := trim(p_room_name);
begin
  if not private.is_room_member(v_code) then
    raise exception '방 참가자만 방 설정을 변경할 수 있습니다.';
  end if;

  if p_room_name is not null and (
    char_length(v_name) not between 1 and 80 or v_name !~ '[^[:space:]]'
  ) then
    raise exception '방 제목은 1~80자로 입력해 주세요.';
  end if;

  -- 기존 날짜 검증을 재사용하며 제목과 날짜를 같은 트랜잭션으로 저장합니다.
  perform public.set_calendar_settings(
    v_code, p_finalized_date, p_schedule_start_date, p_schedule_end_date
  );

  if p_room_name is not null then
    update public.rooms as r
    set room_name = v_name,
        last_activity_at = now()
    where r.room_code = v_code;
  end if;
end;
$$;

revoke all on function public.set_calendar_settings(text, date, date, date, text)
  from public, anon, authenticated;
grant execute on function public.set_calendar_settings(text, date, date, date, text)
  to authenticated;

notify pgrst, 'reload schema';
commit;
