# Cuentas Claras

Contabilidad personal **mes a mes**, pensada para el móvil. Sin cuentas, sin nube y sin publicidad: todos los datos se guardan en el propio dispositivo.

![Vista del mes](capturas/vista-mes.png)

## Qué hace

- **Mes a mes**: balance, ingresos, gastos fijos, gastos variables y ahorro acumulado.
- **Ingresos recurrentes**: la nómina se crea una vez y se repite sola; los extras se apuntan cuando llegan.
- **Gastos fijos automáticos**: alquiler, luz, seguros, suscripciones… se aplican solos cada mes.
- **Estados de pago**: los gastos fijos nacen en amarillo **Pendiente** y los marcas **Pagado** en azul con un toque; la nómina y los variables nacen en azul. El estado no altera los totales.
- **Control del histórico**: un cambio de importe puede aplicarse **solo a ese mes** o **desde ese mes en adelante**, sin reescribir el pasado.
- **Omitir un mes** sin borrar el gasto fijo, y recuperarlo con un toque.
- **Límites de gasto variable** mensuales: crea un límite con nombre (por ejemplo «Gastos diarios», 150 €), ve metiendo gastos dentro y recibe avisos al acercarte. Cada mes puede tener su propio importe.
- **Gastos dentro del límite**: los gastos variables de cada límite aparecen **debajo de su tarjeta**, con su estado e importe. La sección **Otros gastos variables** recoge solo los que no tienen límite, para no duplicarlos.
- **Análisis**: evolución de 6 o 12 meses, reparto por categorías, comparativa con el mes anterior y tabla mes a mes.
- **Copias de seguridad** en JSON e informe CSV.
- **Funciona sin conexión** y se instala como una app.
- Modo claro y oscuro automáticos.

## Publicar en GitHub Pages (5 minutos)

1. Crea un repositorio **público**, por ejemplo `cuentas-claras`.
2. Sube **el contenido de esta carpeta** a la raíz del repositorio. No subas la carpeta contenedora: en la raíz deben quedar `index.html`, `styles.css`, `js/`, `icons/`, `manifest.webmanifest`, `sw.js`, `robots.txt` y `.nojekyll`.
   - En GitHub: **Add file → Upload files**, arrastra todo y confirma.
   - Si tu sistema oculta los archivos que empiezan por punto, crea `.nojekyll` a mano (**Add file → Create new file**, nombre `.nojekyll`, contenido vacío). Es opcional, pero evita sorpresas.
3. Ve a **Settings → Pages**.
   - **Source**: `Deploy from a branch`.
   - **Branch**: `main` y carpeta `/(root)`.
   - **Save**.
4. Espera uno o dos minutos. La dirección será:
   `https://TU-USUARIO.github.io/cuentas-claras/`
5. Abre esa dirección en **Chrome (Android)** y instálala:
   menú **⋮ → Instalar aplicación** (o **Añadir a pantalla de inicio**).

> La app necesita HTTPS para que funcionen el modo sin conexión y la instalación. GitHub Pages lo proporciona.

## Primeros pasos

1. **Ajustes → Tu contabilidad**: el control empieza en **diciembre de 2026** por defecto (puedes cambiarlo). El *saldo inicial* es el dinero disponible a 1 de diciembre.
2. **Ingresos → Añadir → Ingreso fijo mensual**: crea la nómina con su importe y día de cobro.
3. **Gastos fijos → Añadir**: alquiler, suministros, seguros, suscripciones…
4. **Gastos variables → Añadir**: supermercado, ocio, gasolina… cuando ocurran.
5. **Límites de gasto**: crea un límite con nombre e importe (por ejemplo «Gastos diarios», 150 €) y añade los gastos dentro.

> La app abre directamente el mes de inicio. Hasta que llegue **diciembre de 2026** verás «Empiezas en diciembre de 2026» y los meses anteriores no cuentan.

## Cómo se comporta cada mes

- Al abrir un mes, los movimientos fijos aparecen solos.
- El número grande es **Balance en cuenta (ingresos - pagos)**: ingresos cobrados − gastos realizados. Los gastos pendientes no restan.
- En **Gastos** se muestra el total del mes y el desglose **Pendientes / Realizados**.
- El **Ahorro acumulado (ingresos - gastos fijos - límites)** resta los gastos fijos completos y el **límite completo** de cada límite, no lo gastado dentro; los gastos variables fuera de límites se restan aparte.
- Al editar un fijo puedes elegir:
  - **Solo este mes**: un ajuste puntual, la plantilla no cambia.
  - **Desde este mes**: el nuevo importe vale para ese mes y los siguientes; los meses anteriores se conservan.
- **Omitir este mes** deja el movimiento fuera de las cuentas sin borrarlo; se puede deshacer desde la lista.
- **Eliminar** permite borrar solo ese mes, dejar de aplicarlo desde ese mes (manteniendo el histórico) o eliminar todo.

## Límites de gasto variable

Un límite es un «sobre» mensual con nombre: por ejemplo **«Gastos diarios», 150 €**. Sirve para controlar un tipo de gasto e ir metiendo dentro los gastos del día a día.

1. En **Mes → Límites de gasto → Nuevo** (o en **Límites → + Límite**), ponle nombre y un máximo mensual.
2. Para apuntar un gasto dentro, pulsa el **+** de la tarjeta o abre la tarjeta y elige **Añadir gasto**. La categoría ya viene seleccionada y el gasto aparece **debajo de la tarjeta** del límite.
3. La tarjeta muestra **gastado / límite**, la barra y cuánto queda.
4. El aviso salta al **80 %** (ámbar) y al **superar el límite** (rojo): lo verás mientras escribes el importe, al guardar y en el aviso de la parte superior del mes.
5. Al editar el importe eliges **Solo este mes** o **Desde este mes**:
   - **Solo este mes**: diciembre 150, enero 100 y febrero vuelve a 150.
   - **Desde este mes**: enero y siguientes 100; diciembre no se toca.
6. Para cambiar el nombre: abre la tarjeta → **Editar límite**. El nombre es común a todos los meses; el importe es el que se ajusta por mes.
7. Para quitarlo: abre la tarjeta → **Quitar límite** y elige **solo ese mes** o **desde ese mes**. Los gastos y los límites anteriores se conservan.

Los meses que no toques mantienen el último límite.

Los gastos de cada límite se muestran **debajo de su tarjeta**, con su estado y su importe. La sección **Otros gastos variables** recoge solo los que no pertenecen a ningún límite, para no duplicarlos.

## Pendiente / pagado

- Los **gastos fijos** nacen en **amarillo pastel** con el estado **Pendiente**. Cuando los pagas, toca el check de la izquierda: la fila pasa a **azul** y **Pagado**.
- La **nómina** y los **gastos variables** (incluidos los que añadas dentro de un límite) nacen en **azul** como **Cobrado** o **Pagado**.
- Tocar el check permite volver a **Pendiente** si te equivocas.
- El estado es de cada mes: el alquiler de diciembre puede estar pagado y el de enero pendiente.
- **No cambia los totales**: el gasto pendiente sigue contando en el balance, el límite y el ahorro acumulado; el color es una marca de seguimiento.
- Lo que ya tenías se migra así: los fijos de meses pasados quedan pagados; los del mes actual y los siguientes, pendientes; la nómina y los variables, pagados.

## Tus datos

- Se guardan en **IndexedDB**, dentro del navegador del móvil. No se envía nada a ningún servidor.
- Si borras los datos de navegación, desinstalas la app o cambias de dispositivo, **se pierden**. Exporta una copia desde **Ajustes → Copia de seguridad**.
- La app solicita *almacenamiento persistente* y muestra su estado en Ajustes.
- Restaurar una copia **sustituye** todos los datos actuales.
- No hay sincronización entre dispositivos ni entre pestañas: usa una sola pestaña a la vez.

## Archivos

```
index.html            Estructura de la app
styles.css            Diseño (claro y oscuro)
manifest.webmanifest  Metadatos de instalación
sw.js                 Service worker (modo sin conexión)
robots.txt            Pide a los buscadores que no rastreen la app
js/app.js             Arranque, rutas y acciones
js/views.js           Pantallas: mes, análisis, presupuesto, ajustes
js/sheets.js          Formularios y hojas modales
js/model.js           Reglas de negocio y movimientos recurrentes
js/db.js              IndexedDB
js/format.js          Fechas, importes y meses
js/dom.js             Utilidades de interfaz
js/charts.js          Gráficos en canvas
icons/                Iconos de la aplicación
```

## Actualizar la app

1. Sube los archivos modificados al repositorio.
2. Cambia la versión en `sw.js` (`const VERSION = '1.4.3';`) para que se elimine la caché anterior.
3. Abre la app en el móvil y recarga.

## Probarla en el ordenador

```bash
cd app
python -m http.server 8000
```

Abre `http://localhost:8000`. En localhost también se puede instalar.

## Privacidad

Sin analítica, sin publicidad y sin peticiones a terceros. La app solo descarga sus propios archivos. La web publicada incluye `noindex` y `robots.txt` para reducir su aparición en buscadores; el repositorio sigue siendo público (el código puede verse), pero los datos no se suben.

## Limitaciones conocidas

- Un dispositivo a la vez, sin sincronización.
- Los límites son mensuales y se repiten; no hay límite anual.
- Los movimientos fijos son mensuales. Para un gasto anual (seguro, ITV) puedes crear un fijo con **Desde** y **Hasta** el mismo mes, o apuntarlo como gasto variable.
- No hay adjuntos ni fotos de tickets.

## Cómo está hecho

HTML, CSS y JavaScript sin frameworks ni dependencias externas. IndexedDB para los datos, service worker para el modo sin conexión y canvas para los gráficos. Todo el código se puede leer y modificar.

Versión 1.4.3.
