import { describe, expect, it } from "vitest";

import { readFilters, toApiParams } from "./filters";

const query = (search: string) => toApiParams(readFilters(new URLSearchParams(search)));

describe("filtros", () => {
  it("«sin revisar» no incluye lo que ya está en un álbum, salvo que se pida ese álbum", () => {
    expect(query("estado=pendiente").toString()).toBe("review=pending&no_album=true");
    expect(query("estado=pendiente&album=al1").toString()).toBe("review=pending&album_id=al1");
    expect(query("estado=todas").has("no_album")).toBe(false);
  });
});
