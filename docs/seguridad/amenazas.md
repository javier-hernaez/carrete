# Modelo de amenazas (STRIDE)

**Activos**: originales y su organización; credenciales y sesiones; secretos del servidor; copias.
**Actores**: atacante anónimo en internet; quien recibe un enlace público (o a quien se lo reenvían); persona invitada curiosa o maliciosa; software de terceros
comprometido; el propio administrador cometiendo un error.

**Fronteras de confianza**

```
internet ──TLS──▶ Cloudflare ──túnel──▶ cloudflared ──▶ 127.0.0.1:8010 ──▶ app ──▶ db
                                                          └──▶ cola ──▶ worker (sin red, ficheros no fiables)
                                                                          backup (sin red, ve las copias)
```

| Elemento | S (suplantación) | T (manipulación) | R (repudio) | I (divulgación) | D (denegación) | E (elevación) |
|---|---|---|---|---|---|---|
| Inicio de sesión | Contraseña + TOTP; códigos de un solo uso; sin enumeración de usuarios | — | Auditoría de éxitos y fallos con IP | Mensajes idénticos para usuario inexistente y contraseña mala | Límite de intentos sin bloqueo permanente, que no alcanza a quien ya tiene sesión en esa red | Asistente desactivado al existir una cuenta; código de arranque |
| Entrada desde Timón | Pase firmado (HMAC-SHA256) de un minuto y un solo uso; cuenta fija | Algoritmo fijo; destino y caducidad dentro de la firma | Auditoría de entradas con IP; rechazos en el registro | El pase va en el cuerpo, nunca en la dirección ni en los registros | Un rechazo no escribe en la base ni gasta intentos; cuerpo ≤ 4 KB | Lo sensible sigue pidiendo contraseña y código |
| Sesión (cookie) | Identificador aleatorio de 256 bits, hash en la base de datos | `HttpOnly`, `Secure`, `__Host-` | Lista de sesiones visible y revocable | CSP, sin terceros | — | Reautenticación para acciones sensibles |
| API | CSRF: `Origin` estricto + cabecera propia | Validación Pydantic; consultas parametrizadas | Auditoría de acciones relevantes | 404 a lo ajeno; documentación oculta en producción; errores sin detalles | Peticiones ≤ 1 MB, trozos ≤ 50 MB; límites de tamaño; paginación; turnos para la base de datos | Rol comprobado en cada petición, denegación por defecto |
| Subida (tus) | Sesión obligatoria; subida ligada a quien la empezó | SHA-256 recalculado; suma por trozo | Resumen por lote en la auditoría | Deduplicación solo dentro del espacio (no revela otros) | Espacio libre y reserva comprobados al empezar y en cada trozo | Tipo real por contenido; SVG y HTML rechazados |
| Worker | — | Originales en solo lectura | Errores registrados por tarea | Sin red, ni hacia internet ni hacia el equipo: no puede filtrar nada. Sin la clave maestra | Tiempo máximo, `nice`, límites de memoria, CPU y procesos | Sin privilegios, solo lectura, sin capacidades; decodificadores limitados a los formatos admitidos |
| Medios servidos | Sesión y pertenencia en cada fichero | — | — | `Cache-Control: private`; originales como adjunto; `nosniff` | Range para descargas grandes | — |
| Enlaces públicos | Token aleatorio con hash en la base de datos; contraseña opcional (Argon2id) | Solo lectura; crear y retirar, solo el propietario | Alta y retirada en la auditoría; contador de aperturas | Sin nombres, lugares ni ficheros; vídeos sin metadatos; mismo `404` para retirado, caducado e inexistente; token tapado en los registros; sin indexar | Límite de intentos de contraseña | Rutas aparte, sin sesión; cada fichero se comprueba contra el álbum |
| App Android | *Token* del móvil cifrado con una clave del Android Keystore; APK firmado | El puente solo atiende al origen del servidor; Android comprueba la firma al actualizar | Sesiones por dispositivo, revocables | Permiso de toda la galería solo con la copia automática; la persona confirma carpetas y espacio en una pantalla de Android; huella opcional | Solo con wifi por defecto; reintentos con espera | Revocar el móvil cierra también su sesión web |
| Copias | — | Enlaces duros (borrar en `datos/` no afecta) y verificación semanal | Ejecuciones registradas | Carpeta no accesible para app y worker; sin secretos en la copia de configuración | Aviso si la copia se atrasa | Contenedor propio sin red |
| Administración | — | Auditoría de solo inserción (disparador) | Toda acción de administración auditada | El administrador ve todos los espacios; sus acciones quedan en la auditoría | — | Reautenticación |
