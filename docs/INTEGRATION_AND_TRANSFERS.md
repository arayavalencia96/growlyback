# Integración Cashy y transferencias internas

## Alcance

Growly registra la cartera y sus movimientos. Cashy conserva el presupuesto mensual. La integración permite vincular una cuenta, consultar el presupuesto de Cashy y confirmar aportes asociados a ese presupuesto.

Las transferencias de Growly son registros internos entre objetivos y plataformas. No envían dinero ni activos a un banco, broker o red, no convierten monedas y no consumen ni restituyen presupuesto de Cashy.

ARS y USD son siempre saldos de caja disponibles por objetivo y plataforma. Los aportes confirmados desde Cashy se registran como aportes a esa caja; una transferencia interna debita el origen y acredita el destino sin crear una inversión ni un nuevo aporte. USDT es una posición de criptomoneda y se transfiere mediante la ruta de activos.

Las operaciones nuevas son siempre conversiones entre dos unidades en la misma plataforma y objetivo. ARS y USD son caja; USDT y los demás activos son posiciones. Una conversión que entrega una posición reconoce el resultado respecto de su costo promedio, incluso cuando recibe otra inversión. La nueva posición toma como costo el valor recibido en ARS o USD que carga el usuario. Cuando interviene ARS o USD, el valor total debe coincidir con la cantidad de esa moneda. En conversiones directas ARS/USD, ambas cantidades deben corresponder a la cotización ARS por USD ingresada, con una tolerancia de medio centavo de cotización por USD convertido más un centavo de ARS, para admitir cotizaciones redondeadas a dos decimales. Las conversiones entre ARS y USD no generan un resultado realizado de inversión. No se modifican automáticamente los registros anteriores.

El alta de operaciones (`POST /investment-operations`) recibe `type: "conversion"`, `sourceTicker`, `sourceQuantity`, `ticker`, `quantity`, `platform`, `currency`, `totalAmount` y `exchangeRateArsPerUsd`. `currency` es ARS o USD; la cotización representa ARS por USD. `unitPrice` es opcional y el servidor lo calcula como valor total dividido por cantidad recibida. Al modificar una operación se recalculan estos valores y se valida el saldo histórico. Las operaciones anteriores de tipo compra o venta siguen visibles en el historial, pero el alta nueva no las admite.

En objetivos antiguos (`legacy`), los aportes, extracciones y compras o ventas históricas también forman parte del saldo disponible para validar conversiones. Se conserva la compatibilidad con historiales antiguos sin financiación completa, pero una conversión no puede consumir más efectivo del disponible en su fecha, plataforma y moneda.

## Fechas contables y orden de los movimientos

Los formularios envían la fecha de calendario de `America/Buenos_Aires`. Para un registro del día actual, el servidor conserva la hora real en UTC; para una fecha pasada sin hora explícita, el registro se ubica al final de ese día local y se ordena por `createdAt` respecto de otros registros ingresados al final de ese mismo día. Una fecha con hora y zona explícitas conserva su instante; editar sin cambiar la fecha de calendario conserva el instante existente. Los filtros `dateFrom` y `dateTo` con una fecha sin hora comprenden el día local completo.

El libro, los resúmenes y las proyecciones de caja y posiciones aplican el mismo criterio de orden. No se reasignan las horas de registros anteriores, porque reordenarlos podría alterar el costo contable de transferencias ya confirmadas. Una transferencia conserva su `effectiveAt` y sus valores contables; no se permite agregar, editar ni eliminar movimientos u operaciones con un instante anterior o igual al de la última transferencia confirmada, incluso dentro del mismo día.

## Configuración

Las variables están documentadas en `.env.template`. Para habilitar la integración se requieren URLs HTTPS en producción y dos secretos distintos de al menos 32 caracteres.

`CORS_ALLOWED_ORIGINS` acepta una lista separada por comas. Si no se declara:

- producción permite únicamente `https://growly-1a68d.web.app`;
- desarrollo permite además `http://localhost:5173`.

CORS solo controla navegadores. La comunicación backend a backend usa autenticación HMAC y no depende de CORS.

## Aportes desde Cashy

1. El formulario consulta el disponible cuando se abre.
2. Growly registra la solicitud con una clave idempotente.
3. Cashy reserva y confirma el impacto presupuestario.
4. Si el resultado queda pendiente, el cliente consulta el estado antes de permitir un reintento.
5. Las correcciones y anulaciones conservan revisiones y trazabilidad.

La desvinculación impide nuevas operaciones, pero no elimina aportes ya confirmados ni su efecto histórico.

## Transferencias internas

Se admiten:

- efectivo en ARS o USD;
- BTC y USDT identificados por el catálogo confiable;
- cambio de objetivo, plataforma o ambos;
- comisión en la misma unidad transferida;
- transferencias dentro de un mismo objetivo si cambia la plataforma.

No se admiten:

- origen y destino idénticos;
- acciones, CEDEAR, ETF u otros títulos;
- conversiones de moneda o activo;
- cantidades o comisiones superiores al saldo disponible;
- fechas retroactivas;
- un activo que no exista en el objetivo y plataforma de origen.

### Consistencia

- Cada solicitud lleva una clave UUID de idempotencia.
- Repetir la misma clave y contenido devuelve la operación existente.
- Reutilizar la clave con otro contenido produce conflicto.
- El débito, crédito y comisión se ejecutan dentro de una transacción MongoDB.
- El servidor coordina ambos objetivos para evitar carreras de saldo.
- El costo contable se traslada proporcionalmente; la comisión reduce el patrimonio entre objetivos.
- Un estado `pending` debe resolverse mediante consulta de estado. El reintento permanece bloqueado mientras la solicitud está procesándose.

MongoDB debe soportar transacciones. La aplicación valida esa capacidad al iniciar y falla de forma explícita si no está disponible.

## Baja de objetivos

La baja es lógica. El objetivo deja de estar disponible para nuevas operaciones, pero sus referencias históricas se conservan. Si una referencia no puede resolverse, la API informa `Objetivo no disponible` en vez de impedir la baja.

## Endpoints principales

Todos usan el prefijo `/api/v1`.

- `GET /assets/catalog`: catálogo de activos y política de transferencia.
- `GET /transfers/form-context`: orígenes, destinos y saldos habilitados.
- `POST /transfers/preview`: validación sin registrar.
- `POST /transfers`: registra una solicitud idempotente.
- `GET /transfers/by-key/:idempotencyKey`: recupera el resultado conocido.
- `POST /transfers/:id/retry`: reintenta únicamente una operación pendiente no procesada.
- `GET /transfers`: historial del usuario.
- `GET /integration/allocation`: presupuesto mensual de Cashy.
- `POST /integration/contribution/confirm`: confirma un aporte desde Cashy.

## Verificación

```bash
npm run lint:check
npm run test:unit
npm run build
```

Para una prueba manual completa deben existir dos objetivos con efectivo o BTC/USDT en plataformas distintas. Verificar éxito, saldo insuficiente, origen inexistente, destino idéntico, doble clic y recuperación de una solicitud pendiente.

### Diagnóstico en producción

Al iniciar, `integration_config_loaded` informa URLs, longitudes y huellas
truncadas de los secretos sin exponerlos. La huella `outboundFingerprint` de
Growly debe coincidir con `inboundFingerprint` de Cashy.

Cada llamada al peer emite:

- `integration_peer_request_started`: destino y timeout efectivos;
- `integration_peer_request_completed`: estado HTTP y duración;
- `integration_peer_request_rejected`: respuesta HTTP rechazada;
- `integration_peer_request_failed`: error de DNS, conexión, TLS o timeout;
- `integration_request_failed`: error que finalmente recibe el frontend.

Los eventos comparten `requestId` cuando pertenecen a la misma llamada saliente.
