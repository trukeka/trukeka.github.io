/*
  Trukeka · legal/legal.js · v0.01 · 2026-12-19
  Explicación: pone el email de contacto de config.js en las páginas legales
  (elementos con clase «email»). Si aún no hay email, muestra «[email pendiente]».
*/
(function () {
  var email = (window.TRUKEKA && window.TRUKEKA.CONTACTO) || '';
  var els = document.querySelectorAll('.email');
  for (var i = 0; i < els.length; i++) {
    if (email) {
      var a = document.createElement('a');
      a.href = 'mailto:' + email; a.textContent = email;
      els[i].textContent = ''; els[i].appendChild(a);
    } else {
      els[i].textContent = '[email pendiente]';
    }
  }
})();
