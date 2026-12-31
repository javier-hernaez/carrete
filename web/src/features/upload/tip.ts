const HIDDEN = "carrete:sin-consejo-carpeta";

export function folderTipHidden(): boolean {
  try {
    return localStorage.getItem(HIDDEN) === "1";
  } catch {
    return false;
  }
}

export function hideFolderTip() {
  try {
    localStorage.setItem(HIDDEN, "1");
  } catch {
    // Sin almacenamiento local: volverá a salir.
  }
}
