# 0011 — Enlaces públicos de álbumes

- **Estado**: aceptada
- **Fecha**: 2026-12-24

## Contexto

Para enseñar las fotos de un viaje a alguien había que invitarle al espacio, con cuenta y segundo factor, o
mandárselas por WhatsApp, que las deja sin calidad. Immich, Ente o Nextcloud lo resuelven con un enlace.
En Carrete es la primera vez que algo se ve sin sesión, así que tiene que enseñar lo mínimo.

## Decisión

- **Qué se comparte**: un álbum, y solo lo puede hacer el propietario del espacio. El enlace es una vista
  del álbum: lo que se añada después también se ve; lo descartado y lo de la papelera, no.
- **El token** es aleatorio, se guarda solo su SHA-256 (como en invitaciones) y se enseña una vez. Un enlace
  retirado, caducado o inventado responde lo mismo (`404`).
- **Contraseña** opcional, con Argon2id y el límite de intentos del inicio de sesión. Al acertar se entrega
  una cookie firmada, `HttpOnly`, de 12 horas y solo para `/api/v1/public`.
- **Qué sale**: nombre y descripción del álbum, día de cada foto, miniatura y vista previa. Nunca nombres de
  personas o de ficheros, etiquetas, comentarios, lugares ni cámara. Las vistas previas ya van sin
  metadatos; de los vídeos se prepara una copia sin ellos (tarea `public_video`) y hasta que está lista no se
  pueden ver. Los originales llevan la ubicación dentro: solo se descargan si se marca al crear el enlace,
  con aviso.
- **Rutas aparte** (`/api/v1/public/…`), con su propia comprobación en cada fichero, en lugar de abrir
  excepciones en las que piden sesión.
- **Apagado general**: `CARRETE_PUBLIC_LINKS=false` impide crear y deja de abrir los que hubiera.
- Los buscadores no indexan nada (`X-Robots-Tag: noindex, nofollow`) y el registro de accesos tapa el token.

## Consecuencias

- Quien recibe el enlace lo puede reenviar: por eso caduca a los 30 días si no se dice otra cosa, se ve
  cuántas veces se ha abierto y se retira en el acto.
- Lo ya visto o descargado no se puede recuperar.
- El álbum compartido lleva una etiqueta «Con enlace público», para que quien añada fotos lo sepa.
- La copia de los vídeos ocupa disco como cualquier derivado y se puede regenerar.
