import { useId } from "react";

import styles from "./AppShell.module.css";
import { useSession } from "./session";

/** Cambio de espacio. Con un solo espacio solo se muestra su nombre. ``title``: como título de la pantalla. */
export function SpaceSwitcher({ title = false }: { title?: boolean }) {
  const { me, space, setSpace } = useSession();
  const id = useId();
  const active = me.spaces.filter((s) => !s.archived || s.id === space?.id);
  if (active.length <= 1) {
    if (!space) return null;
    return title ? <>{space.name}</> : <span className={styles.spaceName}>{space.name}</span>;
  }
  return (
    <>
      <label htmlFor={id} className="visually-hidden">
        Espacio
      </label>
      <select
        id={id}
        className={title ? styles.spaceTitle : styles.spaceSelect}
        value={space?.id ?? ""}
        onChange={(e) => setSpace(e.target.value)}
      >
        {active.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
    </>
  );
}
