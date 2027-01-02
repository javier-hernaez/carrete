# Cambios

Formato: [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/). Versiones semánticas.

## [Sin publicar]

### Añadido — Resumen del año

- «Más → Resumen del año»: cuántas fotos y vídeos, los meses y el día con más, los álbumes y un vídeo vertical de
  alrededor de un minuto para descargar o compartir. Vale para cualquier año.
- El vídeo cuenta el año, no solo enseña fotos: las cifras se mueven y salen el mes, el día y la hora con más fotos,
  la hoja de contactos de ese día y los álbumes. Las fotos pasan como la película en una cámara y los cortes van a
  120 pulsaciones por minuto, para que cuadren con la música. Lo que no dice nada con pocas fotos se salta.
- El vídeo se monta solo a final de año (del 15 de diciembre al 31 de enero) y entonces se anuncia encima de las
  fotos. Se puede rehacer cuando se quiera, y quitar de él lo que no convenza.
- Lo elegido sale de lo que ya se ha dicho en Carrete (favoritas, comentarios, álbumes, revisión) y de la nitidez
  y la luz; se reparte por meses, días y horas, y no repite escena. Todo se calcula en el propio equipo.
- Si se borra o se descarta algo que salía, el vídeo deja de verse hasta que se rehace.

### Añadido — Subir muchas a la vez

- Al pulsar «Elegir fotos», un consejo: juntarlas antes en una carpeta y subirla entera, que no tiene máximo. Desde
  ahí se elige la carpeta o se sigue con fotos sueltas, y se puede quitar para siempre. No sale en el navegador del
  móvil, que no deja elegir carpetas.

### Añadido — Álbumes

- Subir directamente a un álbum, desde el propio álbum o eligiéndolo en «Subir». Lo que ya está en un álbum no sale
  en Revisar; si se saca de todos, vuelve. Lo que ya estaba en Carrete no se duplica: se mete en el álbum.
- Varias carpetas de una vez, cada una a un álbum con su nombre: en el navegador, al soltarlas o elegir la que las
  contiene; en la app, marcándolas de la galería. Si ya hay un álbum con ese nombre, van a ese.
- Notas en cada álbum, solo para quienes están en el espacio: no salen en el enlace público.
- Fijar álbumes: los fijados salen arriba del todo, para todos los del espacio. En el menú del álbum, «Fijar arriba».
- Buscar y filtrar la lista de álbumes: por nombre, notas o fecha escrita, año, quién subió las fotos, etiquetas
  («Personas» la primera), con vídeos, con notas, con enlace público o sin fotos. Se combinan entre sí.
- Unir álbumes: las fotos de los que se elijan pasan al que está abierto, sin repetirse y sin borrar ninguna. Lo que
  aún se estuviera subiendo a ellos llega también. Sus notas se conservan y sus enlaces públicos dejan de valer.
- Filtro «Personas» siempre a mano dentro del álbum, el primero.

### Añadido — Ubicación

- Una foto que entró sin ubicación, porque Android se la quitó al subirla, se arregla subiéndola otra vez con el
  permiso dado: el original completo ocupa el sitio del otro, sin duplicarse y con sus álbumes, etiquetas y
  comentarios. Y si lo que llega es la copia sin ubicación de una que ya estaba entera, no se añade.
- Los vídeos de Android recuperan la suya sin volver a subirlos: queda en un borrador dentro del propio fichero.
- `carrete locations` arregla así lo que ya había: manda a la papelera las repetidas sin ubicación y dice cuántas
  fotos siguen sin ella.

### Cambiado

- La lista de álbumes va por años según la fecha de las fotos, lo último primero, y en el móvil uno por fila.
- El asa para deslizar rápido de Fotos sale también en la lista de álbumes y dentro de cada uno, con el mes por el
  que se va.
- Dentro del álbum, portada grande y fotos enteras, sin recortar en cuadrados; los días con pocas fotos van juntos.
- Al pasar de foto, va pegada al dedo con la vecina asomando y sigue con el impulso; hacia abajo se cierra, y
  ampliar se hace donde están los dedos.

### Corregido

- Mientras entraban fotos, en Fotos algunas quedaban bajo la cabecera de otro día hasta volver a abrir la app. Ahora
  cada una va siempre con su fecha, los días se cuentan a la vez que llegan y lo que se está viendo no se mueve.
- La portada de un álbum recién subido ya no sale como imagen rota mientras se prepara.
- Una miniatura o vista previa que se quedó vacía por un apagón se rehace sola desde el original (se mira una vez al
  día), y lo que se genera se asegura en el disco antes de darlo por hecho. El original nunca estuvo afectado.
- El resumen del año ya no falla entero porque una foto no se pueda leer, y si falla se vuelve a intentar al día
  siguiente.
- Administración ya no enseña como fallo un trabajo que después salió bien.
- «Resolver las evidentes» solo manda a la papelera copias de verdad. Comparaba las fotos en cadena, así que
  se llevaba también las de una ráfaga y otras que solo se parecían: ahora cada una se compara con la que se queda,
  dos fotos de cámara hechas a distinta hora no son nunca copias, y lo dudoso sigue pendiente de mirar.
- Una foto en negro, blanca o lisa ya no «se parece» a todas las demás lisas.
- Fechas: se entienden las de doce horas (a. m. y p. m.) y las de `FB_IMG_…`, valen las fotos antiguas escaneadas con
  su fecha, y se descartan las que pone una cámara sin hora y las que son posteriores a la subida.
- Una fecha de modificación imposible ya no hace fallar la subida cuando ya está todo subido.
- Si el móvil repite un trozo porque no le llegó la respuesta, el original ya no puede quedar recortado: en cada subida
  escribe una sola petición, y mientras se comprueba y se guarda el fichero nadie más lo abre.
- Una subida que se quedó sin su fichero por un apagón empieza de nuevo sola, en vez de fallar hasta caducar.
- Importar un ZIP con una entrada dañada se salta esa foto y lo dice, en vez de quedarse a medias; las fichas de
  Google con el nombre recortado o con número se encuentran; y una importación que falla se ve como fallida.
- Si la portada elegida para un álbum está en la papelera, sale otra foto en vez de un hueco.
- Los nombres larguísimos con tildes o emoji se recortan sin pasarse de lo que admite el disco.
- Al fijar o mover fechas a mano, un año imposible se rechaza con un aviso claro.

### Seguridad

- Fallar a propósito con el nombre de alguien ya no lo deja fuera: donde tiene una sesión abierta puede volver
  a entrar. Los fallos se cuentan por red (en IPv6, por casa) y no cierran la entrada con llave de acceso.
- Las contraseñas y los códigos se comprueban de uno en uno: mandar muchos a la vez ya no se salta el límite.
  Un código o una invitación, usados dos veces a la vez, solo valen una.
- Avisos nuevos en Administración: muchos fallos con una misma cuenta, y alguien que sabe la contraseña y está
  probando códigos.
- Las peticiones no pasan de 1 MB, salvo los trozos de las subidas, y una subida se para si el disco se llena a
  medio camino.
- `ffmpeg` y `libvips` solo abren los formatos que Carrete admite.
- `worker` y `backup` ya no reciben la clave maestra ni llegan por la red al propio equipo, y `app` se queda sin
  salida a internet. Todos, con límite de procesos y de registros. Al actualizar, `docker compose up -d` vuelve
  a crear las redes.
- Muchas peticiones a la vez ya no paran la web. Bastaban unas sesenta, incluso sin haber entrado: se esperaban
  unas a otras y no contestaba nadie durante medio minuto o más. Ahora hacen cola y salen todas en un momento.
  Quien sube o descarga con mala cobertura tampoco ocupa entretanto la base de datos.
- En el CSV de las exportaciones, un nombre que empiece por «=» es texto y no una fórmula.
- Un dato que la base no puede guardar se rechaza como no válido, no con un error del servidor.

### Corregido — Mapa

- El mapa vuelve a cargar: desde que se actualizó su librería se quedaba vacío. La prueba de extremo a extremo
  pulsa ahora sobre la zona pintada: si se repite, falla antes de publicarse.

### Añadido — Girar

- «Girar» en el visor («Más», o la tecla R) y en la selección: un cuarto de vuelta cada vez, con «Deshacer». Se
  ve girada en todas partes, también en los enlaces públicos y al compartirla con otra app. El original no se
  toca: al descargarlo o exportarlo sale como se subió. Los vídeos no se giran.

### Añadido — Abrir desde Timón

- Timón, el panel del mini PC, abre Carrete con la sesión ya iniciada: le entrega un pase firmado que vale un
  minuto y una sola vez. Lo sensible sigue pidiendo la contraseña y el código. Apagado mientras no se ponga
  `CARRETE_TIMON_SECRET`. Ver el [ADR 0012](docs/adr/0012-entrada-desde-timon.md).

### Añadido — App Android

- Copia automática: las fotos y vídeos nuevos de las carpetas que elijas se suben solos, también con la app
  cerrada. Se activa en Ajustes; por defecto, solo lo nuevo y solo con wifi.
- Compartir desde Carrete con otras apps: una foto desde el visor o varias desde la selección.
- Vídeos y pase de fotos a pantalla completa. Accesos directos a Subir y Revisar al mantener pulsado el icono.
- La cola de subida se ve en Subir: por dónde va, por qué espera y qué ha fallado.
- La app avisa cuando hay versión nueva y la instala. `make app-publish` publica el APK sin reiniciar nada.

### Cambiado — Aspecto y botones

- Diseño nuevo, en claro y en oscuro: blanco o negro, un solo color (amarillo) para la acción principal, y las
  fotos de borde a borde. Cambian también el icono y la letra.
- Barra de abajo con Subir en el centro, en vez del botón flotante que tapaba fotos. «Volver» en todas las
  pantallas interiores.
- Fotos: los filtros, el tamaño y el salto a un mes pasan a dos botones arriba. Se ven muchas más fotos al
  entrar, y el tamaño también se cambia pellizcando.
- Visor y selección: las mismas acciones, con icono y nombre, en el mismo orden; lo menos usado, en «Más». Un
  toque deja solo la foto.
- Los menús suben desde abajo en el móvil. En la app, «atrás» cierra primero el menú o quita la selección.
- Ajustes, álbum, espacio y «Más», reordenados: lo frecuente a la vista y lo demás plegado.
- Salir de un espacio o quitar a alguien pregunta antes.

### Corregido — App Android

- El APK que se ofrecía para descargar no estaba firmado y no se podía instalar.
- La contraseña se veía al escribirla en la pantalla de entrada.
- Revocar un móvil no cerraba lo que tenía abierto dentro de la app.
- Al pasar el móvil a oscuro o a claro, la app volvía a pedir la huella.
- Las barras del sistema se quedaban blancas alrededor del visor.

### Corregido — Revisar una a una

- En pantallas anchas, una foto vertical tapaba los botones «Vale» y «No vale».

### Añadido — Compartir álbumes con quien no tiene cuenta

- En un álbum, «Compartir…» crea un enlace público (solo el propietario del espacio): con caducidad (30
  días si no se cambia), contraseña opcional y, si se quiere, descarga de los originales. Se ve cuántas
  veces se ha abierto y se retira cuando haga falta. Quien lo abre ve las fotos y sus fechas, nunca
  nombres de personas o ficheros, lugares ni el resto del espacio; los vídeos se sirven de una copia sin
  metadatos. `CARRETE_PUBLIC_LINKS=false` los apaga todos. Ver el [ADR 0011](docs/adr/0011-enlaces-publicos.md).
- Los enlaces (también los de invitación) se mandan con el menú de compartir del móvil, donde exista.

### Añadido — Volver a ver las fotos

- «Tal día como hoy»: encima de Fotos, lo de esa fecha en otros años, y si no hay nada, lo de esa semana.
  Se puede ocultar hasta el día siguiente. Los días sin recuerdos sigue saliendo uno al azar.
- Pase de fotos a pantalla completa desde el visor, un álbum o un enlace público. La pantalla del móvil no
  se apaga.
- Comentarios en las fotos, también de quien solo puede mirar, y descripción editable desde el visor.
- Más → Estadísticas: fotos por año, por persona y por cámara, y lo que ocupan.

### Añadido — Buscar y moverse

- Buscador siempre a la vista en Fotos. Entiende varias palabras a la vez y sin tildes: descripción,
  lugar, álbum, etiqueta, cámara, comentarios, año, mes y «vídeos» («playa cádiz agosto 2019»).
- Tamaño de las miniaturas a elegir, recordado en cada dispositivo.
- Atajos de teclado en el visor (favorita, vale, etiquetas, álbum, descargar…). «?» los enseña todos.

### Añadido — Fiabilidad

- Una subida cortada por la conexión se retoma sola al volver. Se ve cómo va desde cualquier pantalla, y
  el navegador avisa antes de cerrar la pestaña a mitad.
- Avisos de «Sin conexión» y de «Hay una versión nueva». Un fallo al pintar una pantalla enseña un mensaje
  con salida, no una página en blanco.
- Las fotos que no se pudieron procesar se reintentan desde el visor, y las tareas fallidas, desde
  Administración → Estado (de una en una o todas), donde también se descartan.
- Avisos nuevos en Administración: hay tareas fallidas, y la verificación semanal lleva más de 9 días sin
  completarse.

### Corregido

- Una tarea que tumbaba al worker (por ejemplo, un fichero que agota la memoria) se repetía sin fin. Ahora
  se da por fallida tras varios intentos y la cola sigue.
- El worker parecía parado durante las tareas largas: ahora da señales también a mitad de una.
- El registro de accesos incluía los *tokens* de los enlaces de invitación y de restablecer: ahora van
  tapados.
- Con el servidor reiniciándose, la web instalada podía guardar la página de error y seguir enseñándola.
- El panel de información del visor tapaba parte de la foto y de los botones.
- El historial de tareas terminadas crecía sin límite: se limpia a los 14 días.

### Añadido — Métricas y latido del worker

- `GET /metrics` en formato Prometheus, con `CARRETE_METRICS_TOKEN` (sin él no existe): peticiones y
  su duración por ruta, cola de tareas, latido del worker, copias, integridad, avisos sin atender y
  disco. Ver «Métricas» en `docs/operacion.md`.
- El worker deja un latido en la base de datos cada minuto. Administración → Estado enseña cuándo fue
  el último y avisa si lleva más de 5 minutos sin dar señales.
- Los registros de acceso llevan `route`, la ruta como plantilla, para agrupar peticiones del mismo
  tipo sin depender de los identificadores.

### Añadido — Bloqueo de la app Android

- App Android: bloqueo opcional con la huella o el PIN del móvil, en Ajustes → «Bloqueo de la app»
  (solo aparece dentro de la app). Lo pide al abrirla y al volver tras más de un minuto fuera; mientras
  está bloqueada no se ven las fotos (desde Android 13, tampoco en la vista de apps recientes) y las
  subidas siguen en segundo plano. Si el móvil se queda sin bloqueo de pantalla, el de la app se quita
  solo.

### Añadido — Línea temporal entera y filtros rápidos

- En Fotos, fichas «Sin álbum» y «Subidas por mí» siempre a la vista, combinables con el resto de
  filtros.
- La línea temporal ocupa desde el principio su altura total: primero llega cuántos elementos hay cada
  día (`GET /days`) y luego solo las páginas del tramo que se ve (`offset` en `GET /assets`). Lo que aún
  no ha llegado se ve como un hueco y, en cuanto llega, con su ThumbHash difuminado.
- Asa para desplazarse rápido, como en la galería del móvil: aparece al desplazar, se arrastra y enseña
  el mes; al soltar se carga solo lo que se ve. «Ir a…» lleva al mes sin recargar la lista.

### Corregido — Subidas desde el móvil en segundo plano

- App Android: la cola dejaba de reintentar con la app cerrada (Android 12+ no deja abrir el servicio
  en primer plano desde segundo plano y el trabajo terminaba en fallo) y no seguía hasta volver a abrir
  la app. Ahora sigue en segundo plano y, además, cada 15 minutos se comprueba si queda algo pendiente.

### Añadido — Etiquetas y revisar en bloque

- Etiquetas en la web: «Etiquetas…» en el visor y en la selección (con «Personas», «Paisajes» y
  «Humor» como sugerencias para empezar), fichas para ponerlas y quitarlas en Revisar sin pasar a la
  siguiente, y página «Más → Etiquetas» para renombrarlas o eliminarlas (sin borrar fotos).
- Filtro por etiquetas con fichas en Fotos y dentro de cada álbum (solo las etiquetas que hay en él,
  con su recuento allí: `GET /tags?album_id=`). Varias a la vez: fotos que las tienen todas.
- Revisar en bloque: cuadrícula de lo pendiente con casillas y «Seleccionar el día» siempre a la vista,
  y las acciones de la selección para todas a la vez. Es el modo por defecto; «Una a una» sigue
  disponible y se recuerda el elegido.
- Seleccionar con el dedo: mantener pulsada una foto la selecciona y, sin soltar, deslizar marca todas
  las que hay entre medias (o las desmarca). Cerca del borde, la página se desplaza sola.
- «Un recuerdo»: una foto al azar de todo el espacio encima de la línea temporal, con «Otra» y
  «Ocultar» (`GET /assets/random`).
- Exportar «Todos los álbumes» y, en cualquier exportación, solo lo que tenga alguna de las etiquetas
  elegidas (`all_albums` y `tag_ids`).

### Cambiado — Selección y álbumes

- Ya no se pueden arrastrar fotos (sobre todo en el móvil, mantener pulsado las «cogía» para moverlas):
  la barra lateral solo enlaza los álbumes y se añade con «Álbum…».
- En Fotos, «Seleccionar el día» aparece solo con la selección en marcha.
- «Eliminar el álbum» pasa al final de la página, dentro de «Más opciones del álbum», con un botón
  rojo y confirmación con «Cancelar».

### Corregido — Móvil

- App Android: se cerraba al pulsar «Elegir del móvil» en móviles cuyo selector de fotos admite menos de
  200 elementos de una vez (normalmente 100). Ahora pide el máximo de cada móvil y la web lo indica.
- App Android: se cerraba al recibir las fotos del selector en Android 15 (no deja leer el original con
  ubicación de esas fotos). Ahora sube la foto tal cual y un fichero ilegible ya no tumba el lote.
- App Android: «Elegir una carpeta» con el selector de carpetas de Android, que sube la carpeta y sus
  subcarpetas sin límite y sin copiar las fotos al móvil.
- App Android: los botones de la web para elegir ficheros (también un .zip) no hacían nada dentro de la
  app.
- App Android: el resumen final de la subida a veces no aparecía (Android descartaba notificaciones por
  exceso de actualizaciones de progreso).
- Web en el navegador del móvil: ya no ofrece «Elegir una carpeta», que ahí no funciona, y remite a la app.
- Varias pantallas (Administración, Repetidas, Exportar, Espacio, Álbumes) se salían por la derecha en
  el móvil: la columna principal crecía con su contenido más ancho. Ahora nada desborda entre 320 y
  412 px de ancho.
- Revisar: en pantallas estrechas, «No vale» y «Vale» van en su propia fila y no quedan cortados.
- Barra de selección: «Todas» y «Cancelar» siempre a la vista; las acciones se deslizan si no caben.
  Ya no tapa la última fila de fotos.
- Auditoría en el móvil como fichas; panel de información del visor opaco; campos de formulario que
  ya no se salen de los diálogos; álbumes en dos columnas desde 320 px.
- Prueba de aislamiento que recorre todas las rutas con un usuario ajeno al espacio y con ids ajenos
  colados en peticiones sobre un espacio propio.

### Cambiado

- Hay un solo administrador (el responsable del servidor; la base de datos no admite un segundo)
  y tiene acceso de propietario a todos los espacios, aunque no sea miembro (los ve en el selector, y
  en la auditoría con todo el detalle). No se le añade como miembro.
- Explicación de lo que puede hacer cada rol: al elegir el rol de una invitación, en «¿Qué puede hacer
  cada rol?» de Miembros y en la pantalla de aceptar la invitación (que también avisa del acceso del
  administrador).

### Añadido — Mapa y lugares

- Nombre del lugar calculado en el servidor con GeoNames, sin servicios externos; búsqueda por lugar.
- Mapa del espacio con MapLibre, agrupado por zonas; al tocar una zona se abre la cuadrícula de ese
  lugar. OpenFreeMap por defecto (`CARRETE_MAP_STYLE_URL`, vacía para ocultarlo).
- «Lugar…» en la selección para poner o quitar la ubicación a mano, con deshacer.
- Sugerencias de álbum a partir de la bandeja de entrada (saltos de fecha y de lugar).
- Llaves de acceso (WebAuthn): entrar con huella, cara o PIN; alta y baja en Ajustes.
- Índice parcial para la línea temporal y prueba de rendimiento con 50 000 elementos.
- ADR 0010.

### Añadido — Funciones principales

- Acceso: asistente inicial, 2FA TOTP con códigos de recuperación, sesiones, invitaciones, roles por
  espacio, límites de intentos, auditoría y administración.
- Subir y ver: subida reanudable (tus), originales inmutables, miniaturas y vídeo, fechas de WhatsApp,
  línea temporal virtualizada, visor y filtros.
- Copias: agente con enlaces duros, volcados y manifiestos, integridad, restauración,
  papelera con purga, estado y avisos.
- Ordenar: revisar con teclado y gestos, selección múltiple, álbumes, favoritas, fechas, repetidas y
  actividad.
- Exportar e importar: ZIP por volúmenes con manifiesto, importación de ZIP y carpetas (WhatsApp, Takeout),
  biblioteca en disco, PWA y documentación de seguridad.
- App Android con «Compartir», cola en segundo plano y APK firmado.

### Añadido — Base del proyecto

- Estructura del repositorio, `Makefile` con todas las órdenes de desarrollo en Docker, `pre-commit`.
- Backend: configuración `CARRETE_*` validada al arrancar, PostgreSQL 17 + Alembic con migraciones al
  arrancar (bloqueo consultivo y volcado previo), cola de tareas sobre PostgreSQL y `worker`,
  `/healthz` y `/readyz`, errores `problem+json`, cabeceras de seguridad, registros JSON, orden
  `carrete`.
- Primera migración: cola de tareas y registro de auditoría de solo inserción.
- Web: armazón (barra inferior en móvil, lateral en escritorio), sistema de diseño con tema claro y
  oscuro, estados vacíos, cliente de la API con tipos generados de OpenAPI.
- Despliegue: `Dockerfile` multi-etapa, `docker-compose.yml` endurecido con redes separadas, copias
  horarias de la base de datos.
- CI: lint, tipos, pruebas con cobertura mínima, auditoría de dependencias, gitleaks, Semgrep, Trivy,
  SBOM y publicación en GHCR solo si todo pasa.
- Documentación: arquitectura, diseño, operación, seguridad y ADR 0001–0006.
