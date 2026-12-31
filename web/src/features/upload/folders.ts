export interface Picked {
  file: File;
  relativePath: string | null;
}

export interface FolderGroup {
  /** ``null``: ficheros sueltos, que no estaban en ninguna carpeta. */
  name: string | null;
  files: Picked[];
}

/**
 * Reparte lo elegido por carpetas, cada una un futuro álbum. Manda la de fuera, salvo que sea una sola y
 * únicamente tenga otras dentro («Viajes» → «Lisboa», «Asturias»): entonces cuentan las de dentro.
 */
export function byFolder(files: readonly Picked[]): FolderGroup[] {
  const paths = files.map((f) => f.relativePath?.split("/") ?? []);
  const outer = new Set(paths.filter((p) => p.length > 1).map((p) => p[0]));
  const nested = outer.size === 1 && paths.every((p) => p.length !== 2);
  const groups = new Map<string | null, Picked[]>();
  files.forEach((file, i) => {
    const path = paths[i] ?? [];
    const name = path.length < 2 ? null : (nested ? path[1] : path[0]) || null;
    const group = groups.get(name);
    if (group) group.push(file);
    else groups.set(name, [file]);
  });
  return [...groups].map(([name, list]) => ({ name, files: list }));
}

/** Lee lo soltado al arrastrar, incluidas carpetas enteras, con su ruta relativa. */
export async function filesFromDataTransfer(dt: DataTransfer): Promise<Picked[]> {
  const entries = Array.from(dt.items)
    .map((item) => (typeof item.webkitGetAsEntry === "function" ? item.webkitGetAsEntry() : null))
    .filter((e): e is FileSystemEntry => e !== null);
  if (entries.length === 0) return Array.from(dt.files).map((file) => ({ file, relativePath: null }));
  const out: Picked[] = [];
  for (const entry of entries) await walk(entry, out);
  return out;
}

async function walk(entry: FileSystemEntry, out: Picked[]): Promise<void> {
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) => {
      (entry as FileSystemFileEntry).file(resolve, reject);
    });
    const path = entry.fullPath.replace(/^\//, "");
    out.push({ file, relativePath: path.includes("/") ? path : null });
    return;
  }
  if (entry.isDirectory) {
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    // readEntries devuelve los hijos por tandas: hay que llamar hasta que no queden.
    for (;;) {
      const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => {
        reader.readEntries(resolve, reject);
      });
      if (batch.length === 0) break;
      for (const child of batch) await walk(child, out);
    }
  }
}

export function filesFromInput(list: FileList | null): Picked[] {
  return Array.from(list ?? []).map((file) => ({
    file,
    relativePath:
      file.webkitRelativePath && file.webkitRelativePath.includes("/") ? file.webkitRelativePath : null,
  }));
}
