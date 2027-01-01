# Operación

Cómo instalar, actualizar, volver atrás y recuperar Carrete en el mini PC. Todas las órdenes se lanzan
desde `deploy/` y no necesitan `sudo`.


## Instalar

```sh
cd deploy
cp .env.example .env
```

Rellena en `.env`:

- `POSTGRES_PASSWORD` y `CARRETE_SECRET_KEY`: cada uno con `openssl rand -hex 32`. **Guárdalos en tu
  gestor de contraseñas**: sin `CARRETE_SECRET_KEY` no se pueden leer los secretos de segundo factor.
- `CARRETE_PUBLIC_URL`: la dirección con la que se entra; mientras no haya túnel, `http://127.0.0.1:8010`.
- `CARRETE_ROOT`: carpeta raíz, por defecto `/home/javier/carrete`, con `datos/` (fotos) y `copias/`
  (copias de seguridad) dentro. Van juntas para que la copia de originales use enlaces duros (ADR 0008).

Después:

```sh
./scripts/preparar-carpetas.sh   # crea las carpetas con tu usuario como dueño
docker compose up -d
docker compose ps                # app, worker, db y backup «healthy»
curl http://127.0.0.1:8010/readyz
```

Si la configuración no es válida, `app` no arranca y sus registros dicen qué variable corregir:
`docker compose logs app`. También: `docker compose run --rm app carrete check-config`.

## Actualizar

Automático: cada `push` a `main` que pasa el CI publica `ghcr.io/javier-hernaez/carrete:latest`, y el
Watchtower del equipo (`market_watchtower`) recrea `app` y `worker` en menos de un minuto. Al arrancar,
`app` hace un volcado de la base de datos y aplica las migraciones pendientes.

A mano: `docker compose pull && docker compose up -d`.

**Si el paquete de GHCR es privado**, Watchtower necesita credenciales para descargarlo:
comprobar cómo las tiene hoy para Atalaya (`docker inspect market_watchtower`, variables
`REPO_USER`/`REPO_PASS` o un `config.json` montado) y usar las mismas. No se modifica el contenedor
de Watchtower.

## Volver a una versión anterior

Cada publicación lleva también la etiqueta del commit. En `.env`:

```sh
CARRETE_IMAGE=ghcr.io/javier-hernaez/carrete:<sha-del-commit>
```

y `docker compose up -d`. Las migraciones siguen el patrón expandir/contraer, así que la versión anterior
funciona con el esquema nuevo. Watchtower no toca una imagen fijada por *sha*. Para volver a seguir las
publicaciones, deja `CARRETE_IMAGE` en `:latest`.

## Si una migración falla

`app` y `worker` no arrancan (código de salida 3) y el registro indica el volcado previo:

```sh
docker compose logs app | grep -i migra
ls "$CARRETE_DATA_DIR/db-premigracion/"
```

1. Vuelve a la versión anterior (apartado anterior): seguirá funcionando con el esquema de antes.
2. Abre una incidencia con el mensaje de error.
3. Si la base de datos hubiera quedado dañada, restaura el volcado previo (apartado siguiente).

## Copias de seguridad

El contenedor `backup` (orden `carrete backup-agent`) trabaja solo:

| Qué | Cuándo | Dónde (`CARRETE_ROOT/copias/`) |
|---|---|---|
| Originales nuevos (enlace duro o copia verificada) | cada 2 minutos | `originals/` |
| Volcado de la base de datos, verificado | cada hora | `db/horarias` (48), `db/diarias` (30), `db/mensuales` (12) |
| Manifiestos legibles por espacio | cada noche | `manifests/<espacio>/AAAA-MM-DD.jsonl` (30) |
| `docker-compose.yml` y nombres de las variables de `.env` | cada noche | `config/` |
| Verificación de integridad (SHA-256 de originales y copias) | cada semana | resultado en Administración |

Lo purgado de la papelera se conserva en `originals/` 30 días más (en total, 60 días para recuperar).

Órdenes útiles:

```sh
docker compose exec backup carrete backup          # copia inmediata de todo
docker compose exec backup carrete backup base     # solo la base de datos
docker compose exec backup carrete verify          # verificación de integridad ahora
docker compose ps backup                            # «unhealthy» si el último volcado tiene más de 2 h
```

**Las copias están en el mismo disco que las fotos**: protegen de errores y borrados, no de
la rotura del disco, el robo o el incendio del mini PC. No borres las fotos de los móviles hasta tener
una copia externa.

## Restaurar

```sh
deploy/scripts/restore.sh                        # el volcado horario más reciente
deploy/scripts/restore.sh carrete-20261110T1600Z.dump
```

Para `app` y `worker`, restaura la base de datos, devuelve a `datos/originals/` los originales que
falten (desde `copias/originals/`, comprobando su SHA-256) y vuelve a arrancar. El `worker` regenera las
miniaturas y vistas previas que falten. Después: `docker compose exec backup carrete verify`.

La misma secuencia (crear → copiar → destruir → restaurar → comprobar) se prueba en cada cambio:
`tests/test_conservation.py::test_restore_from_scratch`.

Si PostgreSQL no se pudiera restaurar, los manifiestos (`copias/manifests/`) dicen qué original
(`originals/ab/cd/<sha256>.<ext>`) es cada foto, con su fecha, álbumes y estado.

## Papelera y purga

Eliminar manda a la papelera; se recupera durante 30 días. Una tarea nocturna del `worker` purga lo que
lleve más de 30 días; el original solo se borra del disco si ningún otro elemento lo usa. «Vaciar
papelera» (solo el propietario, tecleando el nombre del espacio) purga en el momento. No existe ninguna
otra forma de borrar originales.

## Avisos

El `worker` revisa cada 15 minutos y avisa en Administración si: el disco pasa del 80 % o del 90 %, la
copia de la base de datos tiene más de 2 horas, hay originales sin copiar desde hace más de 15 minutos,
la verificación de integridad encuentra problemas o lleva más de 9 días sin completarse, hay tareas
fallidas. Al momento avisa también si hay ráfagas de accesos fallidos (desde una red o con una cuenta) o si
alguien acierta una contraseña y falla cinco veces el código: ahí la contraseña ya no es secreta y hay que
cambiarla.

Las tareas fallidas se ven en Administración → Estado, con «Reintentar» y «Descartar». Descartar una solo
la quita de la lista: el original sigue guardado y la foto se puede volver a procesar desde el visor.

## Enlaces públicos

El propietario de un espacio comparte un álbum con «Compartir…»; desde ahí mismo se retira. Para apagarlos
todos a la vez, `CARRETE_PUBLIC_LINKS=false` en `.env` y `docker compose up -d`: no se crean y los que hubiera
dejan de abrirse (vuelven si se quita). Qué enseñan y qué no: [ADR 0011](adr/0011-enlaces-publicos.md).

## Importar fotos antiguas

**Desde la web**: arrastra carpetas enteras o un `.zip` exportado de WhatsApp o de Google Fotos
(Takeout). El ZIP se importa en segundo plano con sus fechas y ubicaciones (`.json` de Takeout).

**Desde un disco del mini PC** (sin pasar por la red):

```sh
docker compose run --rm -v /media/disco/Fotos:/importar:ro app \
  carrete import /importar --space "Familia" --albums
```

`--albums` crea un álbum por cada carpeta de primer nivel; `--user lucia` atribuye la subida a otra
persona (por defecto, al propietario del espacio). Lo que ya estaba no se duplica.

## Fotos sin ubicación

Android quita la ubicación a lo que lee una app sin ese permiso. Para arreglarlo basta con dar el permiso y
volver a subir las fotos: las que ya estaban enteras se saltan y las demás se completan en su sitio.

```sh
docker compose exec app carrete locations           # cuántas hay, sin cambiar nada
docker compose exec app carrete locations --apply   # junta las repetidas y arregla los vídeos
```

La segunda orden manda a la papelera las copias sin ubicación de las fotos que también están con ella; lo que
tuvieran (álbumes, etiquetas, comentarios, favorita) pasa a la que se queda.

## Exportar

- **Desde la web** (Más → Exportar): ZIP de un álbum, varios o el espacio entero (solo propietario), en
  partes de 4 GB que se descargan de forma reanudable. Incluye `carrete-manifest.json` y `.csv`.
  Caducan a los 7 días.
- **A una carpeta del servidor** (solo administrador): define `CARRETE_EXPORT_ROOTS` (p. ej.
  `/exportar`) y monta ese disco en `app` y `worker` (`- /media/usb:/exportar` en `volumes`).
- **Biblioteca en disco**: `CARRETE_ROOT/datos/library/<Espacio>/<Álbum>/…`, enlaces duros que se
  regeneran cada noche (o con «Regenerar ahora» en Administración, o `docker compose exec app carrete
  library`). Se puede abrir y copiar con cualquier explorador aunque Carrete esté parado.

## App Android

**Compilar** (dentro de Docker, sin instalar nada):

```sh
CARRETE_PUBLIC_URL=https://carrete.tu-dominio.com android/build.sh
make app-publish
```

`make app-publish` deja el APK firmado en `CARRETE_ROOT/datos/app-android/`, sin reiniciar nada. Desde ese
momento la app instalada avisa de que hay versión nueva y la instala ella misma. Carrete solo ofrece un APK
**firmado**: uno sin firma no se puede instalar, así que ni se enseña.

La primera vez crea la **clave de firma** `android/keystore.jks` y su contraseña en
`android/.keystore-password`. **Guarda las dos con tus copias de seguridad y en el gestor de
contraseñas**: Android solo deja actualizar una app instalada si la nueva versión va firmada con la misma
clave. Para que el CI firme igual, súbelas a GitHub (Settings → Secrets → Actions):
`ANDROID_KEYSTORE_B64` (`base64 -w0 android/keystore.jks`) y `ANDROID_KEYSTORE_PASSWORD`; y la variable
`CARRETE_PUBLIC_URL`.

**Instalar**: Ajustes → App para el móvil → «Descargar la app», abrirla en el móvil y escanear el QR.

**Prueba guiada en un móvil real**:
1. Instalar, escanear el QR, entrar con usuario, contraseña y código.
2. En WhatsApp, elegir 50 fotos de un chat → Compartir → Carrete → espacio → Subir.
3. Apagar la pantalla a mitad de la subida; esperar a la notificación «Subida terminada».
4. Comprobar en la web que están las 50, una sola vez, con su fecha. Repetir el paso 2: «ya estaban».
5. Con «solo con wifi» (por defecto, para vídeos), compartir un vídeo con datos móviles: debe esperar.
6. En Ajustes → Copia automática, elegir la cámara y activarla. Hacer una foto con la app cerrada: debe
   aparecer sola en el espacio elegido.

**Copia automática.** Pide permiso para ver toda la galería, solo al activarla. Por defecto sube lo nuevo, no
lo que ya había, y solo con wifi. Lo que se sube lo ven todos los miembros del espacio elegido. Los originales
del móvil no se tocan. Algunos fabricantes matan las apps en segundo plano: si se retrasa, quita a Carrete el
ahorro de batería en los ajustes del móvil; en cualquier caso, se pone al día al abrir la app.

**Móvil perdido o robado**: Ajustes → Sesiones y dispositivos → «Cerrar» en ese móvil. Se cierra también lo que
tuviera abierto dentro de la app.

## Mapa y lugares

- El nombre del lugar (ciudad y país) se calcula en el mini PC con datos de GeoNames incluidos en la
  imagen: ninguna coordenada sale de aquí.
- El mapa usa **OpenFreeMap** si `CARRETE_MAP_STYLE_URL` no está definida. Para otro proveedor, pon la
  dirección de su estilo; para quitar el mapa, déjala vacía (`CARRETE_MAP_STYLE_URL=`). Después,
  `docker compose up -d`. Si el proveedor sirve teselas o fuentes desde otro dominio, la CSP las
  bloqueará (ADR 0010).
- El lugar se calcula al procesar cada foto. Las que ya estaban antes de tener mapa lo reciben solas:
  el worker rellena 5 000 por hora.
- Las fotos de WhatsApp no traen ubicación, y Android la quita al compartir salvo con la app de Carrete
  (permiso `ACCESS_MEDIA_LOCATION`). Se pone a mano con «Más → Poner el lugar» en la selección.

## Llaves de acceso

Ajustes → Llaves de acceso → «Añadir». Solo funcionan en la dirección de `CARRETE_PUBLIC_URL` (con
HTTPS, o `localhost`): una llave creada en `http://127.0.0.1:8010` no vale en la dirección pública. Créalas
entrando por ella. Si cambia la dirección, las llaves anteriores dejan de valer: hay que entrar con
contraseña y volver a crearlas. La contraseña y la 2FA siguen valiendo; quitar una llave pide volver a identificarse.

## Abrir Carrete desde Timón

Timón, el panel del mini PC, puede abrir Carrete con la sesión ya iniciada ([ADR 0012](adr/0012-entrada-desde-timon.md)).
En su carpeta, crea el secreto que comparten y déjalo en `.env`:

```sh
python3 -m timon pase carrete --en ~/work/Carrete/deploy/.env --variable CARRETE_TIMON_SECRET
```

Añade ahí `CARRETE_TIMON_USER=` con tu nombre de usuario y haz `docker compose up -d`. En `timon.toml`, la app
`carrete` lleva `pase = "/api/v1/auth/timon"`. Para quitarlo, deja el secreto vacío.

El pase vale por la contraseña y el código del móvil, así que la contraseña de Timón tiene que ser igual de buena.

## Exponer a internet

Solo con la revisión ASVS sin hallazgos altos y con confirmación expresa. Carrete sale por un túnel de
Cloudflare: `cloudflared` corre en el equipo como servicio y abre la conexión hacia Cloudflare, así que no
hay puertos abiertos en el router.

1. En Cloudflare Zero Trust → Networks → Tunnels, añade al túnel un nombre público, por ejemplo
   `carrete.tu-dominio.com`, con servicio `http://localhost:8010`.
2. En `.env`: `CARRETE_PUBLIC_URL=https://carrete.tu-dominio.com` y `docker compose up -d`.

`cloudflared` entra por `127.0.0.1:8010` y pasa la IP del visitante en `X-Forwarded-For`. Carrete solo
cree esa cabecera si viene de `CARRETE_TRUSTED_PROXIES` (el propio equipo y las redes de Docker), así que
la auditoría y el límite de intentos ven la IP real.

Cortar el acceso desde internet (p. ej. ante un incidente): quitar el nombre público del túnel en
Cloudflare, o `docker compose stop app` si hace falta cortarlo ya. La app sigue entera y se puede volver a
abrir sin perder nada.

## Rotar secretos

- `POSTGRES_PASSWORD`: `docker compose exec db psql -U carrete -c "ALTER USER carrete PASSWORD '…'"`,
  cámbiala en `.env` y `docker compose up -d`.
- `CARRETE_SECRET_KEY`: invalida los secretos de segundo factor; habrá una orden para
  volver a cifrarlos con la clave nueva.

## Mover a otro equipo

1. `docker compose exec backup carrete backup` (copia reciente).
2. `docker compose down`.
3. Copia `CARRETE_ROOT` entera y `deploy/.env` al equipo nuevo con `rsync -aH` (**-H conserva los
   enlaces duros**; sin él, las copias ocuparían lo mismo que las fotos).
4. En el equipo nuevo: `./scripts/preparar-carpetas.sh` (comprueba permisos) y
   `deploy/scripts/restore.sh`.

## Registros

JSON por la salida estándar, una línea por evento, con `request_id`. Cada petición lleva `path` (la
dirección, sin parámetros) y `route` (la ruta como plantilla, p. ej. `/api/v1/spaces/{space_id}/albums`),
para agrupar todas las de un mismo tipo:

```sh
docker compose logs -f app worker
docker compose logs app | grep '"level": "error"'
docker compose logs app | grep '"status": 5'                     # errores del servidor
docker compose logs --since 1h app | grep -c '"route": "/api/v1/uploads'   # subidas en la última hora
```

No contienen contraseñas, *tokens*, IP ni contenido de ficheros.

## Métricas

Para vigilar Carrete desde fuera (Prometheus, Uptime Kuma, Grafana…). Define `CARRETE_METRICS_TOKEN`
en `.env` (`openssl rand -hex 32`) y reinicia `app`; sin él, `/metrics` no existe.

```sh
curl -H "Authorization: Bearer $CARRETE_METRICS_TOKEN" http://127.0.0.1:8010/metrics
```

```yaml
# prometheus.yml
scrape_configs:
  - job_name: carrete
    static_configs: [{ targets: ["127.0.0.1:8010"] }]
    authorization: { credentials: "<CARRETE_METRICS_TOKEN>" }
```

| Métrica | Qué vigilar |
|---|---|
| `carrete_database_up` | `0`: la base de datos no responde (el resto de métricas de estado faltan) |
| `carrete_http_requests_total{route,status}` | Errores `5xx` y `429` por ruta |
| `carrete_http_request_duration_seconds` | Histograma de duración por ruta (p. ej. el percentil 95) |
| `carrete_jobs{state,kind}` | Tareas en cola, en curso y fallidas, por tipo |
| `carrete_jobs_oldest_ready_age_seconds` | Si pasa de unos minutos, el worker está parado o no da abasto |
| `carrete_worker_last_seen_timestamp_seconds` | Último latido del worker (uno por minuto) |
| `carrete_backup_last_success_timestamp_seconds{kind}` | La copia de la base de datos debería ser de hace menos de 2 h |
| `carrete_backup_last_run_ok{kind}`, `carrete_backup_pending_originals` | Copias fallidas u originales sin copiar |
| `carrete_integrity_last_run_ok`, `carrete_integrity_problems` | Resultado de la última verificación |
| `carrete_open_notices{severity}` | Avisos de Administración sin atender |
| `carrete_disk_free_bytes`, `carrete_disk_total_bytes` | Espacio del disco de los datos |
| `carrete_build_info{version}`, `carrete_start_time_seconds` | Versión en marcha y reinicios |

Las peticiones se cuentan en memoria y vuelven a cero al reiniciar `app`; el resto se lee de la base
de datos en cada consulta. No llevan datos personales: las rutas van como plantilla, sin
identificadores. El latido del worker se ve también en Administración → Estado, que avisa si lleva más
de 5 minutos callado.
