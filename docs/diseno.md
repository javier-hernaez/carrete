# Sistema de diseño

Fuente: [`web/src/design-system/tokens.css`](../web/src/design-system/tokens.css). Ningún componente usa
valores sueltos de color, tamaño o tiempo: todo sale de estos *tokens*.

## Principios

1. **Las fotos mandan.** Blanco o negro alrededor; nada compite con las imágenes, que van de borde a borde.
2. **Móvil primero.** Lo que más se usa, abajo, al alcance del pulgar; en escritorio (≥ 768 px), barra lateral.
3. **Una acción principal por pantalla.** Es la única en amarillo. Lo demás va en gris, y lo poco usado, en «Más».
4. **Nada da miedo.** Toda acción se puede deshacer; lo que no, pregunta antes.
5. **Rápida de verdad.** Respuesta optimista, marcadores con el color de cada foto (ThumbHash).
6. **Siempre se sabe qué falta.** Contadores visibles.

## Dónde va cada cosa

- **Barra de abajo** (móvil): Fotos, Álbumes, Subir, Revisar y Más. Quien solo puede mirar ve el mapa en lugar
  de Subir y Revisar. En escritorio es la barra lateral, y «Subir» pasa a la cabecera.
- **Barra de arriba** (`PageTitle`): el título, un dato debajo y las acciones de esa pantalla, a la derecha.
  «Volver» sale en todo lo que no está en la barra de abajo.
- **Menús y formularios** (`Dialog`): en el móvil suben desde abajo. Si no hay nada escrito, tocar fuera cierra.
- **Acciones sobre fotos** (`ActionRow`): icono con su nombre, siempre en el mismo orden en el visor y en la
  selección. Un icono sin texto solo se usa en la barra de arriba, y con `label`.
- **«Atrás» de Android** cierra lo último que se ha abierto (`useBackHandler`) antes de cambiar de página.

## Color

Neutros sin tinte y un único color, el **amarillo de las cajas de película**. El amarillo no se lee como texto
sobre blanco: ahí los enlaces y el foco van en negro. Tema claro y oscuro según el sistema
(`prefers-color-scheme`), forzable con `data-theme="light|dark"` en `<html>`. El visor es siempre oscuro.

| Token | Claro | Oscuro | Uso |
|---|---|---|---|
| `--color-bg` | `#ffffff` | `#000000` | Fondo de la página |
| `--color-card` | `#f4f4f5` | `#161618` | Tarjetas y listas |
| `--color-surface` | `#ffffff` | `#1a1a1c` | Campos, paneles y diálogos |
| `--color-surface-2` | `#ececee` | `#29292c` | Botones secundarios, fichas, sección activa |
| `--color-border` | `#e2e2e5` | `#2e2e32` | Separadores |
| `--color-text` | `#151517` | `#f5f5f6` | Texto principal; lo elegido en un selector |
| `--color-text-muted` | `#55555c` | `#b2b2b9` | Texto secundario (≥ 4,5:1 sobre el fondo) |
| `--color-text-subtle` | `#64646b` | `#9c9ca4` | Texto terciario (≥ 4,5:1, comprobado con axe) |
| `--color-accent` | `#ffc21a` | `#ffc21a` | Acción principal y fotos seleccionadas |
| `--color-on-accent` | `#1a1400` | `#1a1400` | Texto sobre el acento |
| `--color-link`, `--color-focus` | `#151517` | `#ffd15c` | Enlaces y foco |
| `--color-danger` | `#b42318` | `#ff9389` | Acciones destructivas |

La app Android repite estos colores en `res/values*/colors.xml`.

## Tipografía

**Schibsted Grotesk** variable (`--font-ui`), servida desde el propio servidor (paquete
`@fontsource-variable`, sin Google Fonts ni CDN). Una sola familia: la jerarquía sale del tamaño y del peso
(400, 500, 600 y 700).

Escala: 12 · 14 · 16 · 18 · 22 · 28 · 36 px (`--text-xs` … `--text-3xl`).

## Espaciado, radios, sombras

- Espaciado en múltiplos de 4 px: `--space-1` (4) … `--space-16` (64).
- Radios: `--radius-sm` 6 · `--radius-md` 12 (campos) · `--radius-lg` 18 (tarjetas y paneles) · `--radius-full` (botones y fichas).
- Sombras: `--shadow-sm` · `--shadow-md` · `--shadow-lg` (más densas en tema oscuro).

## Movimiento

`--duration-fast` 150 ms · `--duration-normal` 200 ms · `--duration-slow` 250 ms, con `--ease-out`.
Con `prefers-reduced-motion: reduce` todas valen 0.

## Accesibilidad

- Zonas táctiles de al menos `--touch-target` (44 px).
- Foco visible siempre (`:focus-visible`, contorno `--color-focus`).
- Enlace «Saltar al contenido» al principio de cada página (en la app no: es para el teclado).
- Iconos decorativos con `aria-hidden`; los que llevan significado, con `label`.
- ESLint con `jsx-a11y` en modo estricto; `axe` en Playwright.

## Componentes

| Componente | Notas |
|---|---|
| `Icon` | Iconos propios de trazo en cuadrícula de 24 px. `label` para darles significado |
| `Logo`, `LogoMark` | Carrete visto de frente con sus perforaciones |
| `Button` | `primary` (amarillo), `secondary` (gris), `ghost` y `danger`. Con forma de píldora y ≥ 44 px |
| `IconButton` | Solo icono, con `label` obligatorio y contador opcional |
| `ActionButton`, `ActionRow` | Icono con su nombre debajo: acciones del visor y de la selección |
| `Dialog` | Panel desde abajo en el móvil, centrado en escritorio. `light`: se cierra tocando fuera |
| `Menu`, `MenuItem` | Lista de acciones con icono dentro de un `Dialog` |
| `Card`, `FoldCard` | Tarjeta, y tarjeta plegada con un resumen de cómo está |
| `EmptyState` | Estado vacío con la marca: el sitio donde la identidad se deja ver |

## Identidad

El carrete fotográfico aparece, amarillo y con los agujeros en negro, en el logotipo, el icono de la aplicación y los estados vacíos. La
interfaz de trabajo (cuadrícula, revisar, visor) no lleva adornos.
