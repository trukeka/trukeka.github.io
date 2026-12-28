<!-- Trukeka · README.md · v0.10 · 2026-12-28
     Explicación: qué es Trukeka y cómo está montada. -->
# Trukeka

App instalable (PWA) para prestarse, cederse o intercambiar puzzles y libros entre vecinos, con créditos que solo se ganan prestando.

- **App:** HTML, CSS y JavaScript sin compilar, publicada con GitHub Pages.
- **Datos:** Supabase (plan gratuito). El esquema completo está en `supabase/esquema.sql`.
- **Configuración:** `config.js` lleva la dirección y la clave pública de Supabase.
- **Páginas legales:** `legal/` (normas, privacidad, contacto, borrar cuenta). El email de contacto se pone una sola vez en `config.js` (`CONTACTO`).
- **Administración:** `admin/` (trukeka.github.io/admin/). Entrada propia; solo cuentas de la tabla `admins` de Supabase. Denuncias, usuarios, artículos, préstamos, invitaciones, créditos, estadísticas y registro de decisiones (`supabase/migracion-v0.06.sql`).
- **Alta:** primero el código de invitación y después los datos. Quien no tiene código puede apuntarse a la lista de espera para entrar, que se gestiona en el panel, en Invitaciones (`supabase/migracion-v0.08.sql`). El código que confirma el email lo envía la función `supabase/functions/lista-avisos` desde Gmail (secretos `CORREO_USUARIO` y `CORREO_CLAVE` en Supabase).
- **Contacto:** formulario en `#/contacto` (`supabase/v0.12/` a `v0.14/`). Cada consulta es una conversación: se responde y se cierra en el panel, en Mensajes, y la persona la sigue desde Contacto. Si vuelve a escribir, se reabre.
- **Límite de la prueba:** 10 personas, sin contar las cuentas de la tabla `fuera_del_cupo` (`supabase/v0.11/`). Al llenarse, los códigos dejan de valer y todos reciben un aviso. Se cambia en el panel, en Invitaciones, y no se aplica con el registro libre.
- **Notificaciones al móvil:** Web Push. Cada aviso y mensaje se apunta en `push_cola` (`supabase/v0.10/`) y los envía la función `supabase/functions/notificar`, que crea sus claves la primera vez (no necesita secretos). Si se restaura una copia en otro proyecto, se crean claves nuevas y cada móvil se renueva al abrir la app.
- **Copias:** `.github/workflows/copia-semanal.yml` vuelca la base cada día a un repositorio privado y guarda los 7 últimos días (necesita secretos; ver el archivo).
- **Mantenimiento:** `.github/workflows/mantener-supabase.yml` evita que Supabase pause el proyecto por inactividad.

Al cambiar archivos de la app, sube la versión de su cabecera y la constante `CACHE` de `sw.js` para que los móviles descarguen la nueva versión.
