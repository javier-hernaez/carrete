import { useQuery } from "@tanstack/react-query";

import { api } from "../../api/client";
import styles from "./upload.module.css";

/** Importaciones de ZIP en curso o recientes. */
export function Imports({ spaceId }: { spaceId: string }) {
  const imports = useQuery({
    queryKey: ["imports", spaceId],
    queryFn: () => api.imports(spaceId),
    refetchInterval: (q) =>
      q.state.data?.some((i) => i.state === "queued" || i.state === "running") ? 3000 : 15000,
  });
  const recent = (imports.data ?? []).slice(0, 5);
  if (recent.length === 0) return null;
  return (
    <section aria-label="Importaciones" className={styles.queue}>
      <h2 className={styles.summary}>Importaciones de ZIP</h2>
      <ul className={styles.list}>
        {recent.map((i) => (
          <li key={i.id} className={styles.item}>
            <div className={styles.itemName}>{i.name}</div>
            <div className={styles.status}>
              {i.state === "done"
                ? `${Number(i.counts.imported ?? 0)} importadas, ${Number(i.counts.duplicates ?? 0)} ya estaban, ${Number(i.counts.unsupported ?? 0) + Number(i.counts.suspicious ?? 0) + Number(i.counts.skipped ?? 0)} descartadas`
                : i.state === "failed"
                  ? `Falló: ${i.error ?? ""}`
                  : "Importando…"}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
