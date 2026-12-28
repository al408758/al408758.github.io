create table if not exists public.contador_partida (
  id smallint primary key check (id = 1),
  jugadores jsonb not null default
    '[{"id":1,"name":"Jugador 1","score":0,"color":"#DFF3EC"},{"id":2,"name":"Jugador 2","score":0,"color":"#E8EDFF"}]'::jsonb,
  ultima_actividad timestamptz not null default now(),
  version bigint not null default 1
);

insert into public.contador_partida (id)
values (1)
on conflict (id) do nothing;

alter table public.contador_partida enable row level security;
drop policy if exists "Public can read the scoreboard" on public.contador_partida;
create policy "Public can read the scoreboard"
  on public.contador_partida
  for select
  to anon, authenticated
  using (id = 1);

grant usage on schema public to anon, authenticated;
grant select on public.contador_partida to anon, authenticated;
revoke insert, update, delete on public.contador_partida from anon, authenticated;

create or replace function public.reiniciar_contadores_inactivos()
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  filas_actualizadas integer;
begin
  update public.contador_partida
  set jugadores =
        '[{"id":1,"name":"Jugador 1","score":0,"color":"#DFF3EC"},{"id":2,"name":"Jugador 2","score":0,"color":"#E8EDFF"}]'::jsonb,
      ultima_actividad = pg_catalog.clock_timestamp(),
      version = version + 1
  where id = 1
    and ultima_actividad <= pg_catalog.clock_timestamp() - interval '24 hours';

  get diagnostics filas_actualizadas = row_count;
  return filas_actualizadas > 0;
end;
$$;

create or replace function public.cargar_contadores()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  se_reinicio boolean;
  estado public.contador_partida%rowtype;
begin
  se_reinicio := public.reiniciar_contadores_inactivos();

  select *
  into estado
  from public.contador_partida
  where id = 1;

  if not found then
    raise exception 'No existe la fila del marcador.';
  end if;

  return pg_catalog.jsonb_build_object(
    'jugadores', estado.jugadores,
    'ultima_actividad', estado.ultima_actividad,
    'version', estado.version,
    'reiniciado', se_reinicio,
    'guardado', true
  );
end;
$$;

create or replace function public.guardar_contadores(
  p_jugadores jsonb,
  p_version bigint
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  estado public.contador_partida%rowtype;
  se_reinicio boolean;
begin
  if pg_catalog.jsonb_typeof(p_jugadores) is distinct from 'array' then
    raise exception 'La lista de jugadores no es válida.';
  end if;

  if pg_catalog.jsonb_array_length(p_jugadores) not between 1 and 100 then
    raise exception 'El marcador debe tener entre 1 y 100 jugadores.';
  end if;

  if exists (
    select 1
    from pg_catalog.jsonb_array_elements(p_jugadores) as elemento(jugador)
    where pg_catalog.jsonb_typeof(jugador) is distinct from 'object'
      or pg_catalog.jsonb_typeof(jugador -> 'id') is distinct from 'number'
      or coalesce(jugador ->> 'id', '') !~ '^[1-9][0-9]{0,8}$'
      or pg_catalog.jsonb_typeof(jugador -> 'name') is distinct from 'string'
      or pg_catalog.char_length(jugador ->> 'name') > 30
      or pg_catalog.jsonb_typeof(jugador -> 'score') is distinct from 'number'
      or case
        when coalesce((jugador ->> 'score') ~ '^-?[0-9]{1,16}$', false)
          then pg_catalog.abs((jugador ->> 'score')::numeric) > 9007199254740991
        else true
      end
      or pg_catalog.jsonb_typeof(jugador -> 'color') is distinct from 'string'
      or coalesce(jugador ->> 'color', '') !~ '^#[0-9A-Fa-f]{6}$'
  ) then
    raise exception 'Hay datos de jugador no válidos.';
  end if;

  if (
    select pg_catalog.count(distinct jugador ->> 'id')
    from pg_catalog.jsonb_array_elements(p_jugadores) as elemento(jugador)
  ) <> pg_catalog.jsonb_array_length(p_jugadores) then
    raise exception 'Los identificadores de jugador deben ser únicos.';
  end if;

  select *
  into estado
  from public.contador_partida
  where id = 1
  for update;

  if not found then
    raise exception 'No existe la fila del marcador.';
  end if;

  se_reinicio := public.reiniciar_contadores_inactivos();
  if se_reinicio then
    select *
    into estado
    from public.contador_partida
    where id = 1;

    return pg_catalog.jsonb_build_object(
      'jugadores', estado.jugadores,
      'ultima_actividad', estado.ultima_actividad,
      'version', estado.version,
      'reiniciado', true,
      'guardado', false
    );
  end if;

  if p_version is distinct from estado.version then
    return pg_catalog.jsonb_build_object(
      'jugadores', estado.jugadores,
      'ultima_actividad', estado.ultima_actividad,
      'version', estado.version,
      'reiniciado', false,
      'guardado', false
    );
  end if;

  update public.contador_partida
  set jugadores = p_jugadores,
      ultima_actividad = pg_catalog.clock_timestamp(),
      version = version + 1
  where id = 1
  returning * into estado;

  return pg_catalog.jsonb_build_object(
    'jugadores', estado.jugadores,
    'ultima_actividad', estado.ultima_actividad,
    'version', estado.version,
    'reiniciado', false,
    'guardado', true
  );
end;
$$;

revoke all on function public.reiniciar_contadores_inactivos() from public;
revoke all on function public.cargar_contadores() from public;
revoke all on function public.guardar_contadores(jsonb, bigint) from public;
grant execute on function public.cargar_contadores() to anon, authenticated;
grant execute on function public.guardar_contadores(jsonb, bigint) to anon, authenticated;
grant execute on function public.reiniciar_contadores_inactivos() to postgres;

create extension if not exists pg_cron;

select cron.unschedule(jobid)
from cron.job
where jobname = 'reset-contadores-inactivos';

select cron.schedule(
  'reset-contadores-inactivos',
  '* * * * *',
  'select public.reiniciar_contadores_inactivos();'
);

do $$
begin
  if not exists (
    select 1
    from pg_catalog.pg_publication
    where pubname = 'supabase_realtime'
  ) then
    raise exception 'No existe la publicación supabase_realtime.';
  end if;

  if not exists (
    select 1
    from pg_catalog.pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'contador_partida'
  ) then
    alter publication supabase_realtime add table public.contador_partida;
  end if;
end;
$$;

notify pgrst, 'reload schema';
