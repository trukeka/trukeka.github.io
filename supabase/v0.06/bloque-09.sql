-- Trukeka v0.06 · bloque 9 de 9

-- Limpieza diaria: denuncias resueltas y registro de más de 2 años (lo dice la privacidad)
select cron.unschedule('trukeka-limpiar-moderacion') where exists(select 1 from cron.job where jobname = 'trukeka-limpiar-moderacion');
select cron.schedule('trukeka-limpiar-moderacion', '17 4 * * *', $$
  delete from public.registro_admin where creado < now() - interval '2 years';
  delete from public.denuncias where estado = 'resuelta' and resuelta_en < now() - interval '2 years';
  select public._limpiar_inactivos();
$$);

-- Administrador: la cuenta de Jose (para añadir otra, repetir con su nombre de usuario)
insert into public.admins(usuario) select id from public.perfiles where nombre = 'Joxel' on conflict do nothing;
