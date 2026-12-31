import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";

import { api } from "../api/client";
import { EmptyState } from "../design-system/components/EmptyState";
import { Icon, type IconName } from "../design-system/components/Icon";
import { cx } from "../design-system/cx";
import { t, type MessageKey } from "../i18n";
import styles from "./pages.module.css";
import { PageTitle } from "./PageTitle";
import { useSession } from "./session";
import { ShortcutsDialog } from "./Shortcuts";

interface MoreItem {
  label: MessageKey;
  icon: IconName;
  to: string;
  only?: "admin" | "map";
}

/** Por para qué sirven, no por orden de llegada: lo de ordenar, lo del grupo y lo de cada uno. */
const GROUPS: { title: string; items: MoreItem[] }[] = [
  {
    title: "Ordenar",
    items: [
      { label: "nav.map", icon: "map", to: "/mapa", only: "map" },
      { label: "more.tags", icon: "tag", to: "/etiquetas" },
      { label: "more.duplicates", icon: "duplicates", to: "/repetidas" },
      { label: "more.discarded", icon: "discarded", to: "/descartadas" },
      { label: "more.trash", icon: "trash", to: "/papelera" },
    ],
  },
  {
    title: "Espacio",
    items: [
      { label: "more.space", icon: "people", to: "/espacio" },
      { label: "more.activity", icon: "activity", to: "/actividad" },
      { label: "more.year", icon: "calendar", to: "/resumen" },
      { label: "more.stats", icon: "stats", to: "/estadisticas" },
      { label: "more.export", icon: "export", to: "/exportar" },
    ],
  },
  {
    title: "Carrete",
    items: [
      { label: "more.settings", icon: "settings", to: "/ajustes" },
      { label: "more.admin", icon: "admin", to: "/admin", only: "admin" },
    ],
  },
];

export function MorePage() {
  const info = useQuery({ queryKey: ["info"], queryFn: api.info, staleTime: Infinity });
  const { me, space } = useSession();
  const counters = useQuery({
    queryKey: ["counters", space?.id],
    queryFn: () => api.counters(space?.id ?? ""),
    enabled: !!space,
  });
  const [shortcuts, setShortcuts] = useState(false);
  const shown = (item: MoreItem) =>
    item.only === "admin" ? me.is_admin : item.only === "map" ? info.data?.map_enabled === true : true;
  const count = (item: MoreItem) => (item.to === "/repetidas" ? counters.data?.duplicates : undefined);
  return (
    <div className={styles.more}>
      <PageTitle>{t("more.title")}</PageTitle>
      {GROUPS.map((group) => (
        <section key={group.title} className={styles.group} aria-label={group.title}>
          <h2 className={styles.groupTitle}>
            {group.title === "Espacio" && space ? space.name : group.title}
          </h2>
          <ul className={styles.list}>
            {group.items.filter(shown).map((item) => (
              <li key={item.label}>
                <Link to={item.to} className={cx(styles.item)}>
                  <Icon name={item.icon} />
                  <span className={styles.itemText}>{t(item.label)}</span>
                  {!!count(item) && <span className={styles.badge}>{count(item)}</span>}
                  <Icon name="chevron" size={18} />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <p className={cx(styles.version, styles.keysOnly)}>
        <button type="button" className={styles.linkButton} onClick={() => setShortcuts(true)}>
          Atajos de teclado
        </button>
      </p>
      {shortcuts && <ShortcutsDialog onClose={() => setShortcuts(false)} />}
      <p className={styles.version}>
        {info.data && <>{t("more.version", { version: info.data.version })}. </>}
        Nombres de lugares: <a href="https://www.geonames.org/">GeoNames</a> (CC BY 4.0).
      </p>
    </div>
  );
}

export function NotFoundPage() {
  return (
    <EmptyState
      title={t("notFound.title")}
      action={
        <Link to="/" className={cx(styles.link)}>
          {t("notFound.back")}
        </Link>
      }
    >
      {t("notFound.text")}
    </EmptyState>
  );
}
