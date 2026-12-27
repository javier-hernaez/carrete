# Revisión OWASP ASVS 4.0.3, nivel 2

Revisión del código del 12-11-2026. Estado: ✅ cumple · ⚠️ parcial o pendiente ·
— no aplica. Criterio para abrir a internet: **ningún hallazgo alto abierto** → se cumple; los ⚠️
son de prioridad media o baja y están anotados abajo.

| Capítulo | Requisitos clave | Estado | Evidencia |
|---|---|---|---|
| V1 Arquitectura | Modelo de amenazas, capas, componentes conocidos | ✅ | `amenazas.md`, ADR, SBOM |
| V2.1 Contraseñas | ≥ 12, sin composición ni caducidad, lista de comunes, hasta 256 caracteres, cambio con la actual | ✅ | `security/passwords.py`, `test_password_change_closes_other_sessions` |
| V2.2 Autenticación general | Límite de intentos por cuenta y por red, sin bloqueo permanente ni dejar fuera a quien ya está dentro; aviso al usuario y al administrador | ✅ | `security/ratelimit.py`, `services/auth.py`, `test_attempts.py` |
| V2.4 Almacén de credenciales | Argon2id con sal; rehash si cambian los parámetros | ✅ | `passwords.py` |
| V2.5 Recuperación | Sin preguntas secretas; enlace de un solo uso del administrador; códigos de recuperación | ✅ | `services/invitations.py` |
| V2.7–2.8 OTP | TOTP RFC 6238, ventana ±1, sin reutilización, secretos cifrados | ✅ | `security/totp.py`, `test_login_with_totp_and_recovery_code` |
| V2.9 Criptografía de verificadores | — | — | No hay certificados de cliente |
| V3 Sesiones | Identificador aleatorio, hash en servidor, cookie `__Host-` `HttpOnly` `Secure` `SameSite`, caducidad, revocación, reautenticación | ✅ | `services/auth.py`, `test_session_cookie_attributes` |
| V4 Control de acceso | Denegación por defecto, en servidor, 404 a lo ajeno, matriz de roles | ✅ | `services/spaces.py`, `test_spaces_are_isolated`, `test_role_matrix` |
| V4.1 Acceso sin sesión | Solo los álbumes con enlace público en vigor, por rutas aparte y con la comprobación en cada fichero | ✅ | `services/shares.py`, `test_shares.py` |
| V3.5 Tokens firmados | Pases de Timón: firma, algoritmo fijo, destino, caducidad de un minuto y un solo uso | ✅ | `security/timon.py`, `test_timon.py` |
| V4.2.2 CSRF | Origin estricto + cabecera propia; dos excepciones justificadas en el código | ✅ | `security/csrf.py`, `test_csrf_protection`, `test_other_routes_still_refuse_foreign_forms` |
| V5 Validación y codificación | Pydantic, consultas parametrizadas, React escapa, nombres de fichero nunca como rutas | ✅ | `api/*`, `storage/naming.py` |
| V6 Criptografía | AES-256-GCM, HKDF por propósito, CSPRNG | ✅ | `security/crypto.py` |
| V7 Errores y registros | Sin datos sensibles en registros; auditoría de solo inserción; errores sin detalles internos | ✅ | `observability.py`, `test_audit_log_is_append_only`, `test_unhandled_errors_do_not_leak` |
| V8 Protección de datos | `Cache-Control: private`/`no-store`; sin terceros; borrado de cuenta; exportación completa | ✅ | `api/assets.py`, `api/admin.py` |
| V9 Comunicaciones | TLS hasta Cloudflare y túnel cifrado hasta el equipo, HSTS; IP real del visitante en la auditoría | ✅ | `activos.md`; registro de auditoría desde el 2026-11-21 |
| V10 Código malicioso | Dependencias fijadas con hash, análisis en CI | ✅ | `requirements*.txt`, CI |
| V11 Lógica de negocio | Límites de tamaño y espacio; turnos para la base de datos; acciones con deshacer; confirmación proporcional | ✅ | `services/batch.py`, `services/trash.py`, `api/turns.py`, `test_turns.py` |
| V12 Ficheros | Tipo por contenido, sin SVG/HTML, adjunto para originales, ZIP sin rutas y con límites, `ffmpeg` y `libvips` limitados a los formatos admitidos, CSV sin fórmulas | ✅ | `media/sniff.py`, `media/process.py`, `services/imports.py`, `test_import_zip_takeout_and_attacks`, `test_a_playlist_is_not_a_video` |
| V13 API | Esquema validado, `problem+json`, sin documentación en producción | ✅ | `test_docs_hidden_in_production` |
| V14 Configuración | Cabeceras (CSP, nosniff, frame-ancestors…), sin modo depuración, contenedores endurecidos, CI con Trivy | ✅ | `security/headers.py`, `docker-compose.yml` |

## Pendientes (ninguno alto)

1. **Cifrado en reposo** (bajo): riesgo R12 aceptado; LUKS opcional.
2. **Cloudflare ve el tráfico en claro** (bajo): el TLS termina en su red. Aceptado a cambio de no
   abrir puertos; la alternativa es una red privada (VPN) para quien entre desde fuera.
