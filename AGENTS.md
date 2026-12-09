# Growly Back

API de Growly: NestJS 11, TypeScript, MongoDB/Mongoose y JWT. Consulta `README.md` y `docs/` antes de cambiar contratos o flujos. Si existe el directorio padre compartido, aplica también `../AGENTS.md`.

## Convenciones

- Sigue los módulos bajo `src/`: controladores para HTTP, DTOs para entrada y salida, servicios para reglas de negocio y acceso a datos en los componentes correspondientes. Reutiliza servicios y utilidades existentes antes de crear otros.
- Mantén nombres de símbolos nuevos en inglés. Respeta rutas, campos persistidos y respuestas existentes; cualquier cambio de contrato requiere revisar el frontend y actualizar Swagger/OpenAPI y la documentación relevante.
- Valida y transforma la entrada con los DTOs y mecanismos existentes. Comprueba autenticación, autorización y pertenencia de cada recurso al usuario; no confíes en identificadores enviados por el cliente.
- En operaciones financieras, usa cantidades y conversiones de forma consistente; revisa redondeo, monedas, idempotencia y efectos parciales antes de modificar movimientos, inversiones o transferencias. No borres ni migres datos reales sin instrucción expresa.
- Mantén secretos en variables de entorno, no registres tokens, contraseñas ni datos financieros sensibles. Evita devolver detalles internos en errores HTTP.
- Aplica SOLID y DRY con criterio: responsabilidades acotadas, dependencias inyectadas cuando corresponda y lógica compartida en un solo lugar, sin abstraer casos que todavía no lo requieren.

## Verificación y documentación

- Tras implementar, ejecuta las verificaciones existentes pertinentes: `npm run lint:check`, `npm run test:unit`, `npm run build`; usa `npm run test:e2e` cuando el entorno requerido esté disponible y el cambio lo justifique. `npm run lint` modifica archivos, por eso usa `lint:check` para comprobar.
- Puedes ejecutar pruebas existentes. Pide aprobación al usuario antes de escribir o ampliar pruebas unitarias nuevas; primero implementa y verifica la lógica disponible.
- Actualiza `README.md`, `docs/` y los decoradores Swagger afectados si cambian endpoints, modelos visibles, configuración o comportamiento documentado.
- Si trabajas fuera del directorio padre compartido, genera o consulta un grafo local de este repositorio; no asumas que `../graphify-out/graph.json` existe en otro clon.
