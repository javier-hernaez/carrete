import type { Album } from "../../api/client";

const key = (name: string) => name.trim().replace(/\s+/g, " ").toLocaleLowerCase("es");

/** El álbum que ya se llama así, sin distinguir mayúsculas ni espacios de más. */
export function albumNamed(albums: readonly Album[], name: string): Album | null {
  return albums.find((a) => key(a.name) === key(name)) ?? null;
}
