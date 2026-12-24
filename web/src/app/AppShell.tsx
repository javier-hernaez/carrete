import { useQuery } from "@tanstack/react-query";
import { useEffect } from "react";
import { NavLink, Outlet } from "react-router";

import { api } from "../api/client";
import { Icon, type IconName } from "../design-system/components/Icon";
import { Logo } from "../design-system/components/Logo";
import { cx } from "../design-system/cx";
import { t, type MessageKey } from "../i18n";
import styles from "./AppShell.module.css";
import { androidBridge } from "../features/upload/android";
import { UploadStatus } from "../features/upload/UploadStatus";
import { Toaster } from "../features/toast/Toaster";
import { canEdit, useSession } from "./session";
import { applyTheme } from "./theme";
import { SidebarAlbums } from "./SidebarAlbums";
import { Shortcuts } from "./Shortcuts";
import { SpaceSwitcher } from "./SpaceSwitcher";
import { StatusBanner } from "./StatusBanner";

interface NavItem {
  to: string;
  label: MessageKey;
  icon: IconName;
}

const NAV: NavItem[] = [
  { to: "/", label: "nav.photos", icon: "photos" },
  { to: "/revisar", label: "nav.review", icon: "review" },
  { to: "/albumes", label: "nav.albums", icon: "albums" },
  { to: "/mapa", label: "nav.map", icon: "map" },
  { to: "/mas", label: "nav.more", icon: "more" },
];

/** Orden en la barra del móvil: «Subir» cae en el centro. En escritorio manda el de la lista. */
const ORDER: Record<string, string> = {
  "/": "first",
  "/albumes": "second",
  "/revisar": "fourth",
  "/mapa": "fourth",
  "/mas": "fifth",
};

/**
 * Armazón: cabecera y barra lateral en escritorio; en el móvil, barra inferior con «Subir» en el centro (la
 * de arriba la pone cada pantalla con PageTitle).
 * La sección Mapa solo aparece si el servidor tiene un proveedor de teselas configurado.
 */
export function AppShell() {
  const info = useQuery({ queryKey: ["info"], queryFn: api.info, staleTime: Infinity });
  const { me, space } = useSession();
  const counters = useQuery({
    queryKey: ["counters", space?.id],
    queryFn: () => api.counters(space?.id ?? ""),
    enabled: !!space,
    refetchInterval: 60_000,
  });
  const badge = (to: string) =>
    to === "/revisar" ? counters.data?.pending_review : to === "/mas" ? counters.data?.duplicates : undefined;
  const theme = me.preferences.theme as string | undefined;
  useEffect(() => {
    applyTheme(theme);
    if (typeof matchMedia !== "function") return;
    // El móvil puede cambiar solo a oscuro por la noche.
    const system = matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => applyTheme(theme);
    system.addEventListener("change", onChange);
    return () => system.removeEventListener("change", onChange);
  }, [theme]);
  const items = NAV.filter((item) => item.to !== "/mapa" || info.data?.map_enabled === true);
  // Quien solo mira no sube ni revisa: en la barra del móvil deja su sitio al mapa.
  const editor = !space || canEdit(space);
  const phoneOnly = (to: string) =>
    to === "/mapa" ? editor && styles.desktopOnly : to === "/revisar" ? !editor && styles.desktopOnly : null;

  return (
    <div className={styles.shell}>
      {/* Es para el teclado. En la app, Android le daba el foco al desbloquear y aparecía sin venir a cuento. */}
      {!androidBridge() && (
        <a className="skip-link" href="#contenido">
          {t("app.skipToContent")}
        </a>
      )}

      <header className={styles.header}>
        <div className={styles.headerStart}>
          <NavLink to="/" className={cx(styles.brand)} aria-label={t("app.name")}>
            <Logo />
          </NavLink>
          <SpaceSwitcher />
        </div>
        <NavLink to="/subir" className={cx(styles.uploadHeader)}>
          <Icon name="upload" size={20} />
          <span>{t("action.upload")}</span>
        </NavLink>
      </header>

      <nav className={styles.nav} aria-label={t("nav.label")}>
        <ul className={styles.navList}>
          {items.map((item) => (
            <li key={item.to} className={cx(styles[ORDER[item.to] ?? ""], phoneOnly(item.to))}>
              <NavLink
                to={item.to}
                end={item.to === "/"}
                className={({ isActive }) =>
                  [styles.navLink, isActive && styles.active].filter(Boolean).join(" ")
                }
              >
                <span className={styles.navIcon}>
                  <Icon name={item.icon} />
                  {(badge(item.to) ?? 0) > 0 && (
                    <span
                      className={styles.navBadge}
                      aria-label={
                        item.to === "/revisar"
                          ? `${badge(item.to) ?? 0} sin revisar`
                          : `${badge(item.to) ?? 0} grupos de repetidas`
                      }
                    >
                      {(badge(item.to) ?? 0) > 999 ? "999+" : badge(item.to)}
                    </span>
                  )}
                </span>
                <span className={styles.navText}>{t(item.label)}</span>
              </NavLink>
            </li>
          ))}
          {editor && (
            <li className={cx(styles.upload)}>
              <NavLink to="/subir" className={cx(styles.navLink)}>
                <span className={styles.uploadIcon}>
                  <Icon name="plus" />
                </span>
                <span className={styles.navText}>{t("action.upload")}</span>
              </NavLink>
            </li>
          )}
        </ul>
        {space && <SidebarAlbums spaceId={space.id} />}
      </nav>

      <main id="contenido" className={styles.main} tabIndex={-1}>
        <StatusBanner />
        <Outlet />
      </main>

      <UploadStatus />
      <Shortcuts />
      <Toaster />
    </div>
  );
}
