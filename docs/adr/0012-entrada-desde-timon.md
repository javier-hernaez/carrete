# 0012 — Entrar desde Timón sin escribir la contraseña

- **Estado**: aceptada
- **Fecha**: 2026-12-25

## Contexto

[Timón](https://github.com/javier-hernaez/timon) es el panel desde el que se llevan las aplicaciones del
mini PC. Al abrir Carrete desde allí hay que escribir la contraseña y el código del móvil, aunque se acabe de
entrar en el panel. Hace falta una forma de que Carrete se fíe de Timón sin compartir cookies ni contraseñas.

## Decisión

- Timón firma un **pase**: un JWT con HS256 que vale para una sola aplicación, una sola vez y durante un
  minuto. El navegador lo entrega en un formulario a `POST /api/v1/auth/timon`, nunca en la dirección, que se
  queda en historiales y registros.
- Comparten un **secreto** solo para esto (`CARRETE_TIMON_SECRET`). Sin él la ruta no existe (`404`).
- El pase abre la sesión de **una cuenta fija** (`CARRETE_TIMON_USER`): Timón no elige quién entra. Las demás
  personas siguen entrando como siempre.
- Hace de contraseña **y de segundo factor**. No cuenta como haberlos escrito hace un momento: cambiar la
  contraseña, crear llaves de acceso, borrar definitivamente o administrar cuentas los siguen pidiendo.
- La ruta queda **fuera de la defensa CSRF**, porque el formulario viene de otra web a propósito. De dónde sale
  lo demuestra la firma, y un pase que no vale no toca la sesión que hubiera.
- Los pases gastados se recuerdan en memoria, porque `app` es un solo proceso. Tras un reinicio no se acepta
  ninguno firmado antes de arrancar.
- Un pase bueno entra siempre y uno malo solo deja una línea en el registro, con su motivo. **No cuenta para el
  límite de intentos**: adivinar un pase no es posible y, como la ruta acepta formularios de fuera, cualquier web
  podría frenar así el acceso con contraseña de quien la visite.

Se descartaron una cookie común para todo el dominio (un fallo en cualquier aplicación la expondría), guardar en
Timón la contraseña de Carrete y poner delante un proxy que autentique (habría que fiarse de una cabecera).

## Consecuencias

- La contraseña de Timón pasa a abrir también Carrete, sin el código del móvil: tiene que ser larga y no usarse en
  otro sitio. Quien prefiera lo de antes, que deje `CARRETE_TIMON_SECRET` vacío.
- Quien robe el secreto puede abrir esa cuenta hasta que se cambie, pero no pasar de lo que pide reautenticación.
- Las sesiones abiertas así salen en Ajustes como cualquier otra y se cierran igual. Salir de Timón no las cierra.
