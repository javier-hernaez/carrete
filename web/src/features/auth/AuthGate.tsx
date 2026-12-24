import { hashKey, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState, type SubmitEvent, type ReactNode } from "react";

import { api, ApiError } from "../../api/client";
import { errorMessage, hasCode } from "../../app/errors";
import { SessionContext, type SessionValue } from "../../app/session";
import { Button } from "../../design-system/components/Button";
import { TextField } from "../../design-system/components/Field";
import { LogoMark } from "../../design-system/components/Logo";
import { Dialog } from "../../design-system/components/Dialog";
import { EmptyState } from "../../design-system/components/EmptyState";
import { EnrollScreen, LoginScreen, SetupScreen, TotpScreen } from "./screens";
import { androidBridge } from "../upload/android";
import styles from "./auth.module.css";

const RETRY_MS = 10_000;

const isSignedOut = (error: unknown) => error instanceof ApiError && error.status === 401;

/** Un intento cada medio minuto: si la app no consigue sesión, se enseña la entrada de siempre. */
const RECONNECT_MS = 30_000;
/** Lo que se espera a que la app cambie de pantalla después de pedírselo. */
const RECONNECT_WAIT_MS = 15_000;
const RECONNECT_KEY = "carrete:reconexion";

/** Pide a la app que vuelva a conectar. Devuelve cuánto esperarla antes de darla por perdida. */
function askToReconnect() {
  if (Date.now() - Number(sessionStorage.getItem(RECONNECT_KEY) ?? 0) < RECONNECT_MS) return 0;
  sessionStorage.setItem(RECONNECT_KEY, String(Date.now()));
  androidBridge()?.reconnect?.();
  return RECONNECT_WAIT_MS;
}

function Splash() {
  return (
    <div className={styles.page} aria-busy="true" aria-label="Cargando">
      <LogoMark size={48} />
    </div>
  );
}

/** Decide qué ve la persona: asistente, entrar, segundo factor, activarlo o la aplicación. */
export function AuthGate({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const me = useQuery({
    queryKey: ["me"],
    queryFn: api.me,
    retry: false,
    staleTime: 60_000,
    // Sin servidor (reiniciándose, sin red) se vuelve a probar solo.
    refetchInterval: ({ state }) =>
      state.status === "error" && !isSignedOut(state.error) ? RETRY_MS : false,
  });
  const unauthenticated = isSignedOut(me.error);
  const setupState = useQuery({ queryKey: ["setup"], queryFn: api.setupState, enabled: unauthenticated });
  // Con lo guardado en memoria se podía seguir mirando una sesión ya cerrada desde otro sitio.
  useEffect(
    () =>
      queryClient.getQueryCache().subscribe(({ type, query }) => {
        if (type !== "updated" || query.queryHash === hashKey(["me"]) || !isSignedOut(query.state.error))
          return;
        if (queryClient.getQueryState(["me"])?.fetchStatus === "idle")
          void queryClient.resetQueries({ queryKey: ["me"] });
      }),
    [queryClient],
  );
  // Dentro de la app no se entra por la web: se subiría con una sesión y se miraría con otra.
  const [gaveUp, setGaveUp] = useState(false);
  const reconnecting = unauthenticated && !gaveUp && !!androidBridge()?.reconnect;
  useEffect(() => {
    if (!reconnecting) return;
    const timer = window.setTimeout(() => setGaveUp(true), askToReconnect());
    return () => {
      window.clearTimeout(timer);
    };
  }, [reconnecting]);
  const [reauth, setReauth] = useState<{ resolve: () => void; reject: (e: unknown) => void } | null>(null);

  const withReauth = useCallback(async <T,>(action: () => Promise<T>): Promise<T> => {
    try {
      return await action();
    } catch (error) {
      if (!hasCode(error, "reauth_required")) throw error;
      await new Promise<void>((resolve, reject) => {
        setReauth({ resolve, reject });
      });
      return action();
    }
  }, []);

  const value = useMemo<SessionValue | null>(() => {
    if (!me.data || me.data.stage !== "full") return null;
    const data = me.data;
    const space = data.spaces.find((s) => s.id === data.current_space_id) ?? null;
    return {
      me: data,
      space,
      setSpace: (id: string) => {
        queryClient.setQueryData(["me"], { ...data, current_space_id: id });
        void api.updateMe({ last_space_id: id });
      },
      refresh: () => queryClient.invalidateQueries({ queryKey: ["me"] }),
      withReauth,
    };
  }, [me.data, queryClient, withReauth]);

  if (reconnecting) return <Splash />;
  if (me.isPending || (unauthenticated && setupState.isPending)) return <Splash />;
  if (unauthenticated) return setupState.data?.needed ? <SetupScreen /> : <LoginScreen />;
  // Con la sesión ya cargada, un fallo al refrescarla no quita de en medio lo que se estaba viendo.
  if (!me.data) {
    return (
      <div role="alert">
        <EmptyState
          title="No se puede abrir Carrete"
          action={<Button onClick={() => void me.refetch()}>Reintentar</Button>}
        >
          {errorMessage(me.error)} Se volverá a intentar solo.
        </EmptyState>
      </div>
    );
  }
  if (me.data.stage === "totp") return <TotpScreen />;
  if (me.data.stage === "enroll") return <EnrollScreen />;
  if (!value) return <Splash />;

  return (
    <SessionContext.Provider value={value}>
      {children}
      {reauth && (
        <ReauthDialog
          hasTotp={me.data.has_totp}
          onDone={() => {
            reauth.resolve();
            setReauth(null);
          }}
          onCancel={() => {
            reauth.reject(new Error("cancelado"));
            setReauth(null);
          }}
        />
      )}
    </SessionContext.Provider>
  );
}

function ReauthDialog({
  hasTotp,
  onDone,
  onCancel,
}: {
  hasTotp: boolean;
  onDone: () => void;
  onCancel: () => void;
}) {
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const submit = async (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.reauth(password, hasTotp ? code : undefined);
      onDone();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog title="Confirma que eres tú" onClose={onCancel}>
      <form className={styles.form} onSubmit={(e) => void submit(e)}>
        <p>Es una acción sensible: vuelve a introducir tu contraseña.</p>
        <TextField
          label="Contraseña"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
        {hasTotp && (
          <TextField
            label="Código de verificación"
            inputMode="numeric"
            autoComplete="one-time-code"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            required
          />
        )}
        {error && <p role="alert">{error}</p>}
        <Button type="submit" variant="primary" disabled={busy}>
          Confirmar
        </Button>
      </form>
    </Dialog>
  );
}
