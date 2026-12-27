"""Cuentas, sesiones y segundo factor."""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

from sqlalchemy import and_, func, or_, select, update
from sqlalchemy.orm import Session

from app.config import Settings
from app.db.models import AuthSession, RecoveryCode, User
from app.security import crypto, passwords, ratelimit, timon, totp
from app.services import audit
from app.services.audit import RequestInfo
from app.services.errors import Invalid, ReauthRequired, Unauthorized
from app.services.notices import raise_notice

IDLE_TIMEOUT = timedelta(days=30)
ABSOLUTE_TIMEOUT = timedelta(days=90)
DEVICE_TIMEOUT = timedelta(days=365)
PARTIAL_TIMEOUT = timedelta(minutes=15)  # sesión a medias (falta el segundo factor)
REAUTH_WINDOW = timedelta(minutes=15)
LAST_SEEN_THROTTLE = timedelta(minutes=5)

TOTP_PURPOSE = "totp-secret"
INVALID_CREDENTIALS = "Usuario o contraseña incorrectos"

# Fallos en 15 minutos a partir de los que ya no parece un despiste y se avisa al administrador.
BURST = 10
CODE_BURST = 5


def now() -> datetime:
    return datetime.now(UTC)


def normalize_username(username: str) -> str:
    return username.strip().lower()


@dataclass
class IssuedSession:
    session: AuthSession
    token: str


# --- Sesiones ------------------------------------------------------------------------------------------


def issue_session(
    db: Session,
    user: User,
    *,
    stage: str,
    request: RequestInfo,
    kind: str = "web",
    device_name: str | None = None,
    device_id: uuid.UUID | None = None,
) -> IssuedSession:
    token = crypto.new_token()
    lifetime = DEVICE_TIMEOUT if kind == "device" else ABSOLUTE_TIMEOUT
    if stage != "full":
        lifetime = PARTIAL_TIMEOUT
    session = AuthSession(
        user_id=user.id,
        token_hash=crypto.hash_token(token),
        kind=kind,
        stage=stage,
        device_name=device_name,
        device_id=device_id,
        ip=request.ip,
        user_agent=(request.user_agent or "")[:500] or None,
        expires_at=now() + lifetime,
        reauth_at=now(),
        last_seen_at=now(),
    )
    db.add(session)
    db.flush()
    return IssuedSession(session, token)


def resolve_session(db: Session, token: str | None) -> tuple[AuthSession, User] | None:
    if not token or len(token) > 200:
        return None
    row = db.execute(
        select(AuthSession, User)
        .join(User, User.id == AuthSession.user_id)
        .where(AuthSession.token_hash == crypto.hash_token(token))
    ).first()
    if row is None:
        return None
    session, user = row.tuple()
    current = now()
    idle_limit = DEVICE_TIMEOUT if session.kind == "device" else IDLE_TIMEOUT
    if (
        session.revoked_at is not None
        or session.expires_at <= current
        or session.last_seen_at + idle_limit <= current
        or not user.is_active
    ):
        return None
    if current - session.last_seen_at > LAST_SEEN_THROTTLE:
        session.last_seen_at = current
        db.commit()
    return session, user


def root_id(session: AuthSession) -> uuid.UUID:
    """La sesión que ve la persona en la lista: la del móvil, si esta es la que abrió su app."""
    return session.device_id or session.id


def revoke(db: Session, session: AuthSession) -> None:
    """Cierra la sesión y, si es la de un móvil, también la web que tiene abierta su app."""
    db.execute(
        update(AuthSession)
        .where(
            or_(AuthSession.id == session.id, AuthSession.device_id == session.id),
            AuthSession.revoked_at.is_(None),
        )
        .values(revoked_at=now())
    )


def logout(db: Session, session: AuthSession) -> None:
    """Salir desde la app desconecta el móvil entero: si no, volvería a entrar sola al abrirla."""
    revoke(db, db.get(AuthSession, root_id(session)) or session)


def revoke_all(db: Session, user_id: uuid.UUID, *, keep: AuthSession | None = None) -> int:
    """Cierra todas menos ``keep`` (con su móvil, si es la de la app). Devuelve cuántas, sin contar dobles."""
    stmt = (
        update(AuthSession)
        .where(AuthSession.user_id == user_id, AuthSession.revoked_at.is_(None))
        .values(revoked_at=now())
        .returning(AuthSession.device_id)
    )
    if keep is not None:
        root = root_id(keep)
        stmt = stmt.where(AuthSession.id != root, AuthSession.device_id.is_distinct_from(root))
    return sum(1 for device_id in db.scalars(stmt) if device_id is None)


def active_sessions(db: Session, user_id: uuid.UUID) -> list[AuthSession]:
    current = now()
    return list(
        db.scalars(
            select(AuthSession)
            .where(
                AuthSession.user_id == user_id,
                AuthSession.revoked_at.is_(None),
                AuthSession.expires_at > current,
                AuthSession.stage == "full",
                AuthSession.kind != "exchange",
                AuthSession.device_id.is_(None),
            )
            .order_by(AuthSession.last_seen_at.desc())
        )
    )


def _upgrade(session: AuthSession, stage: str = "full") -> None:
    session.stage = stage
    session.reauth_at = now()
    lifetime = DEVICE_TIMEOUT if session.kind == "device" else ABSOLUTE_TIMEOUT
    session.expires_at = now() + lifetime


def require_recent_auth(session: AuthSession) -> None:
    if now() - session.reauth_at > REAUTH_WINDOW:
        raise ReauthRequired("Por seguridad, vuelve a introducir tu contraseña")


# --- Inicio de sesión ----------------------------------------------------------------------------------


def _password_keys(db: Session, username: str, ip: str | None) -> tuple[str, ...]:
    """Los fallos de una cuenta la frenan en todas partes menos donde ya tiene una sesión abierta: si no,
    para dejar fuera a alguien bastaría con saber su nombre y fallar a propósito una y otra vez."""
    open_from = db.scalars(
        select(AuthSession.ip)
        .join(User, User.id == AuthSession.user_id)
        .where(
            User.username == username,
            AuthSession.stage == "full",
            AuthSession.revoked_at.is_(None),
            AuthSession.expires_at > now(),
            AuthSession.ip.is_not(None),
        )
        .distinct()
    )
    if ip and ratelimit.network_of(ip) in {ratelimit.network_of(str(known)) for known in open_from}:
        return ratelimit.keys(ip)
    return ratelimit.keys(ip, f"user:{username}")


def _session_keys(session: AuthSession, request: RequestInfo) -> tuple[str, ...]:
    """Con la sesión ya abierta no cuentan los fallos de la cuenta: serán de otros."""
    return ratelimit.keys(request.ip, f"session:{root_id(session)}")


def _warn_of_burst(db: Session, key: str) -> None:
    kind, _, who = key.partition(":")
    total = ratelimit.count(db, key)
    if kind == "code" and total >= CODE_BURST:
        severity = "critical"
        message = (
            f"Alguien sabe la contraseña de «{who}» y está probando códigos de verificación. Si no es esa "
            "persona, hay que cambiarla ya."
        )
    elif kind in ("ip", "user") and total >= BURST:
        severity = "warning"
        where = f"desde {who}" if kind == "ip" else f"con la cuenta «{who}»"
        message = f"Muchos intentos fallidos de acceso {where} en los últimos 15 minutos"
    else:
        return
    raise_notice(
        db,
        "auth_burst",
        message,
        severity=severity,
        dedup_key=f"auth_burst:{key}",
        detail={kind: who, "count": total},
    )


def _fail(
    db: Session,
    keys: tuple[str, ...],
    *,
    username: str | None,
    user: User | None,
    request: RequestInfo,
    why: str,
) -> None:
    ratelimit.record(db, *keys)
    for key in keys:
        if user is not None or not key.startswith("user:"):  # de cuentas inventadas no se avisa
            _warn_of_burst(db, key)
    audit.record(
        db,
        "auth.login_failed",
        actor_id=user.id if user else None,
        request=request,
        detail={"username": username, "reason": why},
    )
    db.commit()


@ratelimit.turn()
def login(
    db: Session,
    settings: Settings,
    username: str,
    password: str,
    request: RequestInfo,
    *,
    kind: str = "web",
    device_name: str | None = None,
) -> IssuedSession:
    username = normalize_username(username)
    keys = _password_keys(db, username, request.ip)
    ratelimit.check(db, *keys)
    user = db.scalar(select(User).where(User.username == username))
    valid = passwords.verify_password(user.password_hash if user else None, password)
    if user is None or not valid or not user.is_active:
        _fail(db, keys, username=username, user=user, request=request, why="credentials")
        raise Unauthorized(INVALID_CREDENTIALS, code="invalid_credentials")

    if passwords.needs_rehash(user.password_hash):
        user.password_hash = passwords.hash_password(password)
    if user.has_totp:
        stage = "totp"
    elif settings.require_2fa:
        stage = "enroll"
    else:
        stage = "full"
    issued = issue_session(db, user, stage=stage, request=request, kind=kind, device_name=device_name)
    if stage == "full":
        _logged_in(db, user, request)
    return issued


def _logged_in(
    db: Session, user: User, request: RequestInfo, *, detail: dict[str, str] | None = None
) -> None:
    user.last_login_at = now()
    ratelimit.clear(db, f"user:{user.username}", f"code:{user.username}")
    audit.record(db, "auth.login", actor_id=user.id, request=request, detail=detail)


def login_from_timon(
    db: Session, settings: Settings, passes: timon.PassChecker, token: str, request: RequestInfo
) -> IssuedSession:
    """Abre sesión a quien trae un pase bueno. Vale por la contraseña y el segundo factor, pero no por
    haberlos escrito hace un momento: las acciones sensibles los siguen pidiendo."""
    passes.redeem(token)
    user = db.scalar(select(User).where(User.username == normalize_username(settings.timon_user or "")))
    if user is None or not user.is_active:
        raise timon.InvalidPass("user")
    issued = issue_session(db, user, stage="full", request=request)
    issued.session.reauth_at = now() - REAUTH_WINDOW
    _logged_in(db, user, request, detail={"via": "timon"})
    return issued


@ratelimit.turn()
def verify_second_factor(
    db: Session, settings: Settings, session: AuthSession, user: User, code: str, request: RequestInfo
) -> None:
    """Completa un inicio de sesión a medias con un código TOTP o de recuperación."""
    # Aparte de los de la contraseña: hasta aquí solo llega quien ya la sabe.
    keys = ratelimit.keys(request.ip, f"code:{user.username}")
    ratelimit.check(db, *keys)
    if _check_code(db, settings, user, code, request):
        _upgrade(session)
        _logged_in(db, user, request)
        return
    _fail(db, keys, username=user.username, user=user, request=request, why="second_factor")
    raise Unauthorized("Código incorrecto", code="invalid_code")


def _check_code(db: Session, settings: Settings, user: User, code: str, request: RequestInfo) -> bool:
    # Con la fila bloqueada: el mismo código, mandado dos veces a la vez, solo vale una.
    db.refresh(user, with_for_update=True)
    if user.totp_secret_enc is None:
        return False
    secret = crypto.decrypt(settings.master_key, TOTP_PURPOSE, user.totp_secret_enc)
    step = totp.verify(secret.decode(), code, last_step=user.totp_last_step)
    if step is not None:
        user.totp_last_step = step
        return True
    if "-" in code or len(code.strip()) >= 10:
        recovery = db.scalar(
            select(RecoveryCode).where(
                RecoveryCode.user_id == user.id,
                RecoveryCode.used_at.is_(None),
                RecoveryCode.code_hash == totp.hash_recovery_code(code),
            )
        )
        if recovery is not None:
            recovery.used_at = now()
            left = remaining_recovery_codes(db, user.id) - 1
            audit.record(db, "auth.recovery_code_used", actor_id=user.id, request=request)
            raise_notice(
                db,
                "recovery_code_used",
                f"{user.display_name} ha entrado con un código de recuperación (le quedan {left})",
                severity="info",
                detail={"user_id": str(user.id)},
            )
            return True
    return False


def remaining_recovery_codes(db: Session, user_id: uuid.UUID) -> int:
    return int(
        db.scalar(select(func.count()).where(RecoveryCode.user_id == user_id, RecoveryCode.used_at.is_(None)))
        or 0
    )


@ratelimit.turn()
def reauthenticate(
    db: Session,
    settings: Settings,
    session: AuthSession,
    user: User,
    password: str,
    code: str | None,
    request: RequestInfo,
) -> None:
    keys = _session_keys(session, request)
    ratelimit.check(db, *keys)
    ok = passwords.verify_password(user.password_hash, password)
    if ok and user.has_totp:
        ok = code is not None and _check_code(db, settings, user, code, request)
    if not ok:
        _fail(db, keys, username=user.username, user=user, request=request, why="reauth")
        raise Unauthorized("Contraseña o código incorrectos", code="invalid_credentials")
    session.reauth_at = now()
    audit.record(db, "auth.reauth", actor_id=user.id, request=request)


# --- Segundo factor ------------------------------------------------------------------------------------


def start_totp_enrollment(db: Session, settings: Settings, user: User) -> dict[str, str]:
    secret = totp.new_secret()
    user.totp_pending_enc = crypto.encrypt(settings.master_key, TOTP_PURPOSE, secret.encode())
    uri = totp.provisioning_uri(secret, user.username)
    return {"secret": secret, "otpauth_uri": uri, "qr_svg": totp.qr_svg(uri)}


@ratelimit.turn()
def finish_totp_enrollment(
    db: Session, settings: Settings, session: AuthSession, user: User, code: str, request: RequestInfo
) -> list[str]:
    if user.totp_pending_enc is None:
        raise Invalid("Primero hay que generar el código QR", code="no_pending_totp")
    keys = _session_keys(session, request)
    ratelimit.check(db, *keys)
    secret = crypto.decrypt(settings.master_key, TOTP_PURPOSE, user.totp_pending_enc)
    step = totp.verify(secret.decode(), code, last_step=None)
    if step is None:
        _fail(db, keys, username=user.username, user=user, request=request, why="totp_enroll")
        raise Invalid(
            "El código no coincide. Comprueba la hora del móvil y vuelve a probar.", code="invalid_code"
        )
    user.totp_secret_enc = user.totp_pending_enc
    user.totp_pending_enc = None
    user.totp_last_step = step
    codes = replace_recovery_codes(db, user)
    was_enrolling = session.stage == "enroll"
    _upgrade(session)
    if was_enrolling:
        _logged_in(db, user, request)
    audit.record(db, "auth.totp_enabled", actor_id=user.id, request=request)
    return codes


def replace_recovery_codes(db: Session, user: User) -> list[str]:
    db.query(RecoveryCode).filter(RecoveryCode.user_id == user.id).delete()
    codes = totp.new_recovery_codes()
    for code in codes:
        db.add(RecoveryCode(user_id=user.id, code_hash=totp.hash_recovery_code(code)))
    return codes


def disable_totp(db: Session, settings: Settings, user: User, request: RequestInfo) -> None:
    if settings.require_2fa:
        raise Invalid("El segundo factor es obligatorio en esta instancia", code="totp_required")
    user.totp_secret_enc = None
    user.totp_pending_enc = None
    user.totp_last_step = None
    db.query(RecoveryCode).filter(RecoveryCode.user_id == user.id).delete()
    audit.record(db, "auth.totp_disabled", actor_id=user.id, request=request)


# --- Contraseñas ---------------------------------------------------------------------------------------


def set_password(user: User, password: str) -> None:
    try:
        passwords.validate(password, username=user.username)
    except passwords.WeakPasswordError as exc:
        raise Invalid(str(exc), code="weak_password") from exc
    user.password_hash = passwords.hash_password(password)
    user.password_changed_at = now()


@ratelimit.turn()
def change_password(
    db: Session, session: AuthSession, user: User, current: str, new: str, request: RequestInfo
) -> int:
    keys = _session_keys(session, request)
    ratelimit.check(db, *keys)
    if not passwords.verify_password(user.password_hash, current):
        _fail(db, keys, username=user.username, user=user, request=request, why="change_password")
        raise Unauthorized("La contraseña actual no es correcta", code="invalid_credentials")
    set_password(user, new)
    closed = revoke_all(db, user.id, keep=session)
    audit.record(
        db, "auth.password_changed", actor_id=user.id, request=request, detail={"sessions_closed": closed}
    )
    return closed


# --- App Android ---------------------------------------------------------------------------------------

EXCHANGE_TTL = timedelta(seconds=60)


def issue_exchange_code(db: Session, device: AuthSession, user: User, request: RequestInfo) -> str:
    """Código de un solo uso (60 s) con el que la WebView de la app obtiene su propia sesión web."""
    issued = issue_session(
        db,
        user,
        stage="full",
        request=request,
        kind="exchange",
        device_name=device.device_name,
        device_id=device.id,
    )
    issued.session.expires_at = now() + EXCHANGE_TTL
    return issued.token


def exchange_for_web_session(db: Session, code: str, request: RequestInfo) -> IssuedSession | None:
    resolved = resolve_session(db, code)
    if resolved is None or resolved[0].kind != "exchange":
        return None
    exchange, user = resolved
    if exchange.device_id is None:  # sin móvil no se sabría qué sesiones reemplaza
        return None
    name = f"{exchange.device_name} (app)" if exchange.device_name else "App Android"
    # Cada apertura de la app abre una sesión nueva: las anteriores (y el código) dejan de valer. Las de
    # antes de guardar de qué móvil eran se reconocen por el nombre.
    db.execute(
        update(AuthSession)
        .where(
            AuthSession.user_id == user.id,
            AuthSession.revoked_at.is_(None),
            or_(
                AuthSession.device_id == exchange.device_id,
                and_(
                    AuthSession.device_id.is_(None),
                    AuthSession.kind == "web",
                    AuthSession.device_name == name,
                ),
            ),
        )
        .values(revoked_at=now())
    )
    return issue_session(
        db,
        user,
        stage="full",
        request=request,
        kind="web",
        device_name=name,
        device_id=exchange.device_id,
    )
